/**
 * JSON column benchmark: native decoding vs JSON.parse() in JavaScript.
 *
 * All three drivers hand back a JSON column as a ready-made object, so the
 * question is not "who parses" but WHERE the parsing happens: Bun SQL decodes
 * in native code, mariadb and mysql2 call JSON.parse() in JS.
 *
 * Every row is stored twice with identical bytes - once in a JSON column and
 * once in LONGTEXT - so "auto" (driver decodes) and "manual" (fetch text and
 * JSON.parse yourself) can be measured against exactly the same payload.
 */
import * as mariadb from "mariadb";
import mysql from "mysql2/promise";
import { SQL } from "bun";
import {
    runContest,
    printResults,
    printStability,
    saveResults,
    type Contender,
    type BenchmarkResult,
} from "./utils";

const ROUNDS = parseInt(process.env.BENCH_ROUNDS || "7");

const CFG = {
    host: process.env.MARIADB_HOST || "localhost",
    port: parseInt(process.env.MARIADB_PORT || "3306"),
    user: process.env.MARIADB_USER || "root",
    password: process.env.MARIADB_PASSWORD || "password",
    database: process.env.MARIADB_DATABASE || "benchmark_db",
};

/** Payload sizes to sweep, with fewer iterations for the expensive ones. */
const SIZES = [
    { label: "0.2KB", items: 2, iterations: 1500 },
    { label: "4KB", items: 40, iterations: 1000 },
    { label: "64KB", items: 700, iterations: 250 },
];
const ROW_COUNT = 200;

/** A realistic nested document - not a flat string blob. */
function makeDoc(seed: number, items: number) {
    return {
        id: seed,
        name: `record_${seed}`,
        active: seed % 2 === 0,
        score: seed * 1.5,
        tags: ["alpha", "beta", "gamma"],
        items: Array.from({ length: items }, (_, i) => ({
            sku: `sku-${seed}-${i}`,
            qty: i,
            price: i * 3.25,
            attrs: { color: "red", size: i % 5, inStock: i % 3 === 0 },
        })),
    };
}

let admin: mariadb.Connection;

async function seed(items: number) {
    if (!admin) admin = await mariadb.createConnection(CFG);

    await admin.query("DROP TABLE IF EXISTS json_bench");
    await admin.query(`
    CREATE TABLE json_bench (
      id INT AUTO_INCREMENT PRIMARY KEY,
      doc JSON NOT NULL,
      doc_text LONGTEXT NOT NULL
    ) ENGINE=InnoDB
  `);

    for (let i = 0; i < ROW_COUNT; i++) {
        const json = JSON.stringify(makeDoc(i, items));
        // Same bytes in both columns: the only difference is how it is decoded.
        await admin.query(
            "INSERT INTO json_bench (doc, doc_text) VALUES (?, ?)",
            [json, json]
        );
    }

    const [{ bytes }]: any = await admin.query(
        "SELECT AVG(LENGTH(doc_text)) AS bytes FROM json_bench"
    );
    return Math.round(Number(bytes));
}

/* --------------------------- clients --------------------------- */

interface Client {
    rows: (sql: string, params: any[]) => Promise<any[]>;
    close: () => Promise<void>;
}

async function bunClient(): Promise<Client> {
    const sql = new SQL({
        adapter: "mysql",
        hostname: CFG.host,
        port: CFG.port,
        username: CFG.user,
        password: CFG.password,
        database: CFG.database,
        max: 1,
    });
    await sql`SELECT 1`;
    return {
        rows: (text, params) => sql.unsafe(text, params) as Promise<any[]>,
        close: async () => {
            await sql.close();
        },
    };
}

async function mariadbClient(): Promise<Client> {
    const conn = await mariadb.createConnection(CFG);
    return {
        rows: (text, params) => conn.execute(text, params),
        close: () => conn.end(),
    };
}

async function mysql2Client(): Promise<Client> {
    const conn = await mysql.createConnection(CFG);
    return {
        rows: async (text, params) =>
            (await conn.execute(text, params))[0] as any[],
        close: () => conn.end(),
    };
}

const DRIVERS = [
    { name: "Bun SQL", open: bunClient },
    { name: "mariadb", open: mariadbClient },
    { name: "mysql2", open: mysql2Client },
];

/* --------------------------- workload --------------------------- */

const AUTO = "SELECT doc FROM json_bench WHERE id = ?";
const MANUAL = "SELECT doc_text FROM json_bench WHERE id = ?";

/** Touch the decoded document so nothing can be optimised away. */
let sink = 0;
function consume(doc: any) {
    sink += doc.items.length + doc.id;
}

/**
 * Sampled scan of the raw string. `.length` alone is not enough: a driver may
 * hand back a lazily-materialised string, which would make the raw baseline
 * measure less work than the decoding paths it is subtracted from.
 */
function touch(s: string) {
    let h = 0;
    for (let i = 0; i < s.length; i += 512) h += s.charCodeAt(i);
    sink += h;
}

function contenders(): Contender<Client>[] {
    const list: Contender<Client>[] = [];
    for (const { name, open } of DRIVERS) {
        list.push({
            library: `${name} auto`,
            setup: open,
            run: async (c, i) => {
                const rows = await c.rows(AUTO, [(i % ROW_COUNT) + 1]);
                consume(rows[0].doc);
            },
            teardown: (c) => c.close(),
        });
        list.push({
            library: `${name} parse`,
            setup: open,
            run: async (c, i) => {
                const rows = await c.rows(MANUAL, [(i % ROW_COUNT) + 1]);
                consume(JSON.parse(rows[0].doc_text));
            },
            teardown: (c) => c.close(),
        });
        list.push({
            // Baseline: same bytes over the wire, no decoding at all.
            // (raw -> auto) and (raw -> parse) isolate the cost of each
            // decoding strategy from the round-trip and transfer cost.
            library: `${name} raw`,
            setup: open,
            run: async (c, i) => {
                const rows = await c.rows(MANUAL, [(i % ROW_COUNT) + 1]);
                touch(rows[0].doc_text);
            },
            teardown: (c) => c.close(),
        });
    }
    return list;
}

/** Fail loudly if a driver hands back something other than a live object. */
async function verifyDecoding() {
    for (const { name, open } of DRIVERS) {
        const c = await open();
        const auto = (await c.rows(AUTO, [1]))[0].doc;
        const manual = JSON.parse((await c.rows(MANUAL, [1]))[0].doc_text);
        await c.close();

        if (typeof auto !== "object" || auto === null) {
            throw new Error(
                `${name}: JSON column came back as ${typeof auto}, not an object - ` +
                    `the "auto" case would not be doing the same work as "parse".`
            );
        }
        if (JSON.stringify(auto) !== JSON.stringify(manual)) {
            throw new Error(`${name}: auto and parse produced different documents`);
        }
        console.log(`   ✓ ${name}: JSON column decodes to an object`);
    }
}

/**
 * Subtracts the "raw" baseline from each decoding strategy to show what the
 * decoding itself actually costs, in microseconds per document.
 */
function printDecodeCost(results: BenchmarkResult[]) {
    console.log("=".repeat(80));
    console.log("Decoding cost per document (us), measured against the raw baseline");
    console.log("=".repeat(80));
    console.log(
        "\n" +
            "size".padEnd(8) +
            "driver".padEnd(10) +
            "raw us/op".padStart(11) +
            "auto (driver)".padStart(16) +
            "parse (JS)".padStart(13)
    );

    for (const size of SIZES) {
        for (const { name } of DRIVERS) {
            const at = (mode: string) =>
                results.find(
                    (r) => r.operation === size.label && r.library === `${name} ${mode}`
                );
            const raw = at("raw"), auto = at("auto"), parse = at("parse");
            if (!raw || !auto || !parse) continue;

            const us = (r: BenchmarkResult) => r.avgTimePerOp * 1000;
            console.log(
                size.label.padEnd(8) +
                    name.padEnd(10) +
                    us(raw).toFixed(1).padStart(11) +
                    `+${(us(auto) - us(raw)).toFixed(1)}`.padStart(16) +
                    `+${(us(parse) - us(raw)).toFixed(1)}`.padStart(13)
            );
        }
    }
    console.log("");
}

export async function runJsonBenchmarks() {
    console.log("\n🚀 Starting JSON column benchmark...\n");

    const results: BenchmarkResult[] = [];

    try {
        for (const size of SIZES) {
            const bytes = await seed(size.items);
            console.log(
                `\n📊 ${size.label} documents (${bytes.toLocaleString()} bytes avg), ` +
                    `${ROUNDS} x ${size.iterations} ops`
            );
            if (size === SIZES[0]) await verifyDecoding();

            results.push(
                ...(await runContest(size.label, contenders(), {
                    iterations: size.iterations,
                    rounds: ROUNDS,
                }))
            );
        }

        printResults(results, "JSON Column: native decode vs JSON.parse");
        printStability(results, "JSON Column");
        printDecodeCost(results);
        await saveResults(results, "json");
        return results;
    } finally {
        if (admin) await admin.end().catch(() => {});
        if (sink === Number.MIN_SAFE_INTEGER) console.log(sink);
    }
}

if (import.meta.main) {
    runJsonBenchmarks()
        .then(() => {
            console.log("\n✅ JSON benchmark completed!");
            process.exit(0);
        })
        .catch((error) => {
            console.error("❌ Error:", error);
            process.exit(1);
        });
}
