import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

export interface BenchmarkResult {
    operation: string;
    library: string;
    iterations: number;
    duration: number;
    /** Median of all rounds (robust to outliers). */
    opsPerSecond: number;
    avgTimePerOp: number;
    /** Stats below are only filled in by runContest(). */
    stats?: BenchmarkStats;
}

export interface BenchmarkStats {
    rounds: number;
    /** ops/sec of every round, in execution order */
    samples: number[];
    min: number;
    max: number;
    median: number;
    mean: number;
    stddev: number;
    /** relative standard deviation (%) - the noise level of the measurement */
    rsd: number;
    /**
     * Paired score: this contender's ops/sec divided by the geometric mean
     * of all contenders in that same round, then median-ed over rounds. Because every round
     * hits all contenders under the same machine conditions, this cancels
     * out machine-wide stalls (GC, fsync backlog, CPU throttling) and is far
     * more sensitive than the raw number.
     */
    relative?: number;
    relativeMin?: number;
    relativeMax?: number;
}

export interface BenchmarkOptions {
    name: string;
    iterations: number;
    warmup?: number;
}

/**
 * Runs benchmark function and returns results
 */
export async function benchmark(
    name: string,
    fn: () => Promise<void> | void,
    options: BenchmarkOptions
): Promise<Omit<BenchmarkResult, "operation" | "library">> {
    const { iterations, warmup = 100 } = options;

    // Warmup
    for (let i = 0; i < warmup; i++) {
        await fn();
    }

    // Actual benchmark
    const start = performance.now();

    for (let i = 0; i < iterations; i++) {
        await fn();
    }

    const end = performance.now();
    const duration = end - start;
    const opsPerSecond = (iterations / duration) * 1000;
    const avgTimePerOp = duration / iterations;

    return {
        iterations,
        duration,
        opsPerSecond,
        avgTimePerOp,
    };
}

/**
 * Prints results to console as table
 */
export function printResults(results: BenchmarkResult[], title: string) {
    console.log(`\n${"=".repeat(80)}`);
    console.log(`${title}`);
    console.log("=".repeat(80));

    const formatted = results.map((r) => ({
        Operation: r.operation,
        Library: r.library,
        Iterations: r.iterations.toLocaleString(),
        "Duration (ms)": r.duration.toFixed(2),
        "Ops/sec": r.opsPerSecond.toFixed(2),
        "Avg (ms)": r.avgTimePerOp.toFixed(4),
    }));

    console.table(formatted);

    // Performance comparison summary
    console.log("\nPerformance Comparison (Ops/sec):");
    const grouped = groupBy(results, (r) => r.operation);
    
    // Custom sort order
    const sortOrder = ["Bun SQLite", "redis", "Bun Redis"];
    
    const libraries = [...new Set(results.map(r => r.library))].sort((a, b) => {
        // Known libraries first in specific order
        const indexA = sortOrder.indexOf(a);
        const indexB = sortOrder.indexOf(b);
        
        if (indexA !== -1 && indexB !== -1) return indexA - indexB;
        if (indexA !== -1) return -1;
        if (indexB !== -1) return 1;

        // memcached last
        if (a === "memcached") return 1;
        if (b === "memcached") return -1;

        // Alphabetical for others
        return a.localeCompare(b);
    });

    // Prepare table data and calculate column widths
    const headers = ["Operation", ...libraries];
    const widths: Record<string, number> = {};
    headers.forEach(h => widths[h] = h.length);

    const rows = Object.entries(grouped).map(([operation, ops]) => {
        const rowData: any = { Operation: { text: operation, isFastest: false } };
        
        const sorted = [...ops].sort((a, b) => b.opsPerSecond - a.opsPerSecond);
        const winner = sorted[0];
        const runnerUp = sorted[1];

        // Only call a winner when its lead is bigger than the run-to-run
        // noise. runContest() gives us per-round paired scores; if those
        // ranges overlap, the two are indistinguishable and printing a
        // multiplier would invent a result that is not in the data.
        const decided =
            !!winner &&
            !!runnerUp &&
            (winner.stats?.relativeMin !== undefined &&
            runnerUp.stats?.relativeMax !== undefined
                ? winner.stats.relativeMin > runnerUp.stats.relativeMax
                : winner.stats && runnerUp.stats
                  ? winner.stats.min > runnerUp.stats.max
                  : true);

        libraries.forEach(lib => {
            const result = ops.find(o => o.library === lib);
            let text = result ? result.opsPerSecond.toFixed(0) : "-";

            const isWinner = !!result && result === winner;
            if (isWinner && runnerUp && decided) {
                // Lead over the RUNNER-UP, matching speedupMultiplier in the
                // saved JSON. (This used to divide by the slowest contender,
                // which made a 1.01x win read as 1.2x.)
                const multiplier = result.opsPerSecond / runnerUp.opsPerSecond;
                text = `(${multiplier.toFixed(2)}x) ${text}`;
            }

            rowData[lib] = {
                text,
                isFastest: isWinner && decided,
            };
            
            if (text.length > (widths[lib] || 0)) {
                widths[lib] = text.length;
            }
        });
        
        if (operation.length > widths["Operation"]) {
            widths["Operation"] = operation.length;
        }
        
        return rowData;
    });

    // Add padding to widths
    Object.keys(widths).forEach(k => widths[k] += 3);

    // Print Table
    let output = "";
    
    // Header
    output += headers.map((h, i) => {
        return i === 0 ? h.padEnd(widths[h]) : h.padStart(widths[h]);
    }).join("") + "\n";
    
    // Separator
    output += headers.map(h => "-".repeat(widths[h] - 1).padEnd(widths[h])).join("") + "\n";

    // Data Rows
    rows.forEach(row => {
        output += headers.map((h, i) => {
            const cell = row[h];
            if (i === 0) {
                // Operation column: Left Aligned
                return cell.text.padEnd(widths[h]);
            } else {
                // Data columns: Right Aligned
                const padding = " ".repeat(widths[h] - cell.text.length);
                const content = cell.isFastest ? `\x1b[1m${cell.text}\x1b[0m` : cell.text;
                return padding + content;
            }
        }).join("") + "\n";
    });

    console.log(output);
    console.log(
        "(Nx) = winner's lead over the runner-up. No marker means the gap is " +
            "within measurement noise.\n"
    );
}

/**
 * Saves results to JSON file
 */
export async function saveResults(
    results: BenchmarkResult[],
    filename: string
) {
    const resultsDir = path.join(process.cwd(), "results");

    if (!existsSync(resultsDir)) {
        await mkdir(resultsDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filepath = path.join(resultsDir, `${filename}-${timestamp}.json`);

    const data = {
        timestamp: new Date().toISOString(),
        results,
        summary: generateSummary(results),
    };

    await writeFile(filepath, JSON.stringify(data, null, 2));
    console.log(`\n✓ Results saved: ${filepath}`);
}

/**
 * Generates summary statistics
 */
function generateSummary(results: BenchmarkResult[]) {
    const grouped = groupBy(results, (r) => r.operation);
    const summary: Record<string, any> = {};

    for (const [operation, ops] of Object.entries(grouped)) {
        const sorted = ops.sort((a, b) => b.opsPerSecond - a.opsPerSecond);
        const fastest = sorted[0];
        const slowest = sorted[sorted.length - 1];
        const second = sorted[1];

        if (fastest && slowest) {
            summary[operation] = {
                fastest: fastest.library,
                fastestOps: fastest.opsPerSecond,
                slowest: slowest.library,
                slowestOps: slowest.opsPerSecond,
                speedupMultiplier:
                    sorted.length > 1 && second
                        ? fastest.opsPerSecond / second.opsPerSecond
                        : 1,
            };
        }
    }

    return summary;
}

/**
 * Helper: Groups array by key function
 */
function groupBy<T>(
    array: T[],
    keyFn: (item: T) => string
): Record<string, T[]> {
    return array.reduce((result, item) => {
        const key = keyFn(item);
        if (!result[key]) {
            result[key] = [];
        }
        result[key].push(item);
        return result;
    }, {} as Record<string, T[]>);
}

/**
 * Helper: Wait for connection
 */
export async function waitForConnection(
    testFn: () => Promise<boolean>,
    maxRetries = 5,
    delay = 1000
): Promise<boolean> {
    for (let i = 0; i < maxRetries; i++) {
        try {
            if (await testFn()) {
                return true;
            }
        } catch (error) {
            // Continue to retry
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return false;
}



/* ------------------------------------------------------------------ *
 * Stable measurement: interleaved rounds + median + noise reporting
 * ------------------------------------------------------------------ */

export interface Contender<C = any> {
    /** Label shown in the results table */
    library: string;
    /** Called once: open connections, create tables, ... */
    setup: () => Promise<C> | C;
    /** Called before every round, NOT timed: reset data to a known state */
    before?: (ctx: C) => Promise<void> | void;
    /** A single operation. `i` is the index inside the round (0..iterations-1) */
    run: (ctx: C, i: number) => Promise<void> | void;
    /** Called once at the end */
    teardown?: (ctx: C) => Promise<void> | void;
}

export interface ContestOptions {
    iterations: number;
    /** Number of measured rounds per contender. Median is reported. */
    rounds?: number;
    /** Untimed operations before the first round */
    warmup?: number;
    /** Shuffle contender order every round to cancel out ordering bias */
    interleave?: boolean;
    /** Idle time between rounds (ms) so GC / fsync backlog can settle */
    settleMs?: number;
}

function median(values: number[]): number {
    const s = [...values].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Fisher-Yates with a seeded LCG - deterministic across runs. */
function shuffled<T>(items: T[], seed: number): T[] {
    const out = [...items];
    let state = (seed * 48271) % 2147483647 || 1;
    const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
}

function statsOf(samples: number[]): BenchmarkStats {
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const variance =
        samples.reduce((a, b) => a + (b - mean) ** 2, 0) /
        Math.max(1, samples.length - 1);
    const stddev = Math.sqrt(variance);
    return {
        rounds: samples.length,
        samples,
        min: Math.min(...samples),
        max: Math.max(...samples),
        median: median(samples),
        mean,
        stddev,
        rsd: (stddev / mean) * 100,
    };
}

async function timeRound<C>(
    c: Contender<C>,
    ctx: C,
    iterations: number
): Promise<number> {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
        await c.run(ctx, i);
    }
    return performance.now() - start;
}

/**
 * Runs every contender against the same workload, round-robin.
 *
 * Instead of "run A 10k times, then B 10k times" (where any drift in machine
 * state lands entirely on one contender), each round runs a short burst of
 * every contender, and the reported number is the MEDIAN across rounds.
 */
export async function runContest<C = any>(
    operation: string,
    contenders: Contender<C>[],
    options: ContestOptions
): Promise<BenchmarkResult[]> {
    const {
        iterations,
        rounds = 7,
        warmup = Math.max(200, Math.floor(iterations / 10)),
        interleave = true,
        settleMs = 50,
    } = options;

    const ctxs = new Map<string, C>();
    const samples = new Map<string, number[]>();

    for (const c of contenders) {
        ctxs.set(c.library, await c.setup());
        samples.set(c.library, []);
    }

    try {
        // Warmup: JIT, connection handshake, prepared-statement caches,
        // InnoDB buffer pool. Not measured.
        for (const c of contenders) {
            const ctx = ctxs.get(c.library)!;
            await c.before?.(ctx);
            for (let i = 0; i < warmup; i++) await c.run(ctx, i);
        }

        for (let r = 0; r < rounds; r++) {
            // A cyclic rotation would NOT do: it preserves the relative order
            // of every adjacent pair, so a contender that always runs right
            // after another keeps inheriting its warmed caches. Shuffle for
            // real, seeded by the round index so runs stay reproducible.
            const order = interleave ? shuffled(contenders, r + 1) : contenders;

            for (const c of order) {
                const ctx = ctxs.get(c.library)!;
                await c.before?.(ctx);
                if (settleMs) await new Promise((res) => setTimeout(res, settleMs));
                const duration = await timeRound(c, ctx, iterations);
                samples.get(c.library)!.push((iterations / duration) * 1000);
            }
            process.stdout.write(`  round ${r + 1}/${rounds}\r`);
        }
    } finally {
        for (const c of contenders) {
            await c.teardown?.(ctxs.get(c.library)!);
        }
    }
    process.stdout.write("             \r");

    // Paired normalisation: within each round, divide by that round's
    // geometric mean. (A median base would be degenerate with 3 contenders -
    // the middle one would always score exactly 1.000.)
    const relatives = new Map<string, number[]>(
        contenders.map((c) => [c.library, [] as number[]])
    );
    for (let r = 0; r < rounds; r++) {
        const perRound = contenders.map((c) => samples.get(c.library)![r]!);
        const base = Math.exp(
            perRound.reduce((a, v) => a + Math.log(v), 0) / perRound.length
        );
        contenders.forEach((c, idx) =>
            relatives.get(c.library)!.push(perRound[idx]! / base)
        );
    }

    return contenders.map((c) => {
        const st = statsOf(samples.get(c.library)!);
        const rel = relatives.get(c.library)!;
        st.relative = median(rel);
        st.relativeMin = Math.min(...rel);
        st.relativeMax = Math.max(...rel);
        return {
            operation,
            library: c.library,
            iterations,
            duration: (iterations / st.median) * 1000,
            opsPerSecond: st.median,
            avgTimePerOp: 1000 / st.median,
            stats: st,
        };
    });
}

/**
 * Prints median ops/sec, measurement noise, and - importantly - whether the
 * gap between the top two is actually bigger than the noise.
 */
export function printStability(results: BenchmarkResult[], title: string) {
    console.log(`\n${"=".repeat(80)}`);
    console.log(`${title} - stability report`);
    console.log("=".repeat(80));

    const grouped = groupBy(results, (r) => r.operation);

    for (const [operation, ops] of Object.entries(grouped)) {
        console.log(`\n${operation}`);
        const score = (r: BenchmarkResult) =>
            r.stats?.relative ?? r.opsPerSecond;
        const sorted = [...ops].sort((a, b) => score(b) - score(a));

        for (const r of sorted) {
            const st = r.stats;
            const noise = st ? `±${st.rsd.toFixed(1)}%` : "n/a";
            const range = st
                ? `[${st.min.toFixed(0)} .. ${st.max.toFixed(0)}]`
                : "";
            const rel =
                st?.relative !== undefined
                    ? `rel ${st.relative.toFixed(3)} [${st.relativeMin!.toFixed(
                          3
                      )}..${st.relativeMax!.toFixed(3)}]`
                    : "";
            console.log(
                `  ${r.library.padEnd(12)} ${r.opsPerSecond
                    .toFixed(0)
                    .padStart(9)} ops/s  ${noise.padStart(
                    7
                )}  ${range.padEnd(22)} ${rel}`
            );
        }

        const [a, b] = sorted;
        if (a && b && a.stats && b.stats) {
            const gap = ((score(a) / score(b) - 1) * 100).toFixed(1);
            // Compare the paired scores: their ranges only stay apart when the
            // winner won in every single round, not just on average.
            const separated =
                a.stats.relativeMin !== undefined &&
                b.stats.relativeMax !== undefined
                    ? a.stats.relativeMin > b.stats.relativeMax
                    : a.stats.min > b.stats.max;
            console.log(
                separated
                    ? `  => ${a.library} is faster than ${b.library} by ${gap}% (round ranges do not overlap)`
                    : `  => ${a.library} vs ${b.library}: ${gap}% gap is WITHIN the noise, treat as a tie`
            );
        }
    }
    console.log("");
}
