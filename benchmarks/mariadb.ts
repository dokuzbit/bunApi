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

/** Operations per measured round (not per whole benchmark). */
const ITERATIONS = parseInt(process.env.BENCH_ITERATIONS || "2000");
/** Number of measured rounds; the median is reported. */
const ROUNDS = parseInt(process.env.BENCH_ROUNDS || "7");
/** Rows seeded before SELECT/UPDATE rounds. */
const SEED_ROWS = 1000;

const MARIADB_CONFIG = {
    host: process.env.MARIADB_HOST || "localhost",
    port: parseInt(process.env.MARIADB_PORT || "3306"),
    user: process.env.MARIADB_USER || "root",
    password: process.env.MARIADB_PASSWORD || "password",
    database: process.env.MARIADB_DATABASE || "benchmark_db",
};

/* ------------------------------------------------------------------ *
 * Shared schema + fixture management
 *
 * All fixture work goes through ONE admin connection so that every
 * contender starts each round from a byte-identical table state.
 * ------------------------------------------------------------------ */

let admin: mariadb.Connection;

async function getAdmin() {
    if (!admin) {
        const bootstrap = await mariadb.createConnection({
            host: MARIADB_CONFIG.host,
            port: MARIADB_CONFIG.port,
            user: MARIADB_CONFIG.user,
            password: MARIADB_CONFIG.password,
        });
        await bootstrap.query(
            `CREATE DATABASE IF NOT EXISTS \`${MARIADB_CONFIG.database}\``,
        );
        await bootstrap.end();

        admin = await mariadb.createConnection(MARIADB_CONFIG);
        await admin.query(`
      CREATE TABLE IF NOT EXISTS benchmark_test (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        value INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY idx_value (value)
      ) ENGINE=InnoDB
    `);
    }
    return admin;
}

/**
 * TRUNCATE + insert `rows` rows with ids 1..rows and value 0..rows-1.
 * Runs outside the timed section, in bulk, so it is cheap and identical
 * for every contender.
 */
async function resetTable(rows: number) {
    const conn = await getAdmin();
    await conn.query("TRUNCATE TABLE benchmark_test");
    if (rows === 0) return;

    const CHUNK = 500;
    for (let start = 0; start < rows; start += CHUNK) {
        const n = Math.min(CHUNK, rows - start);
        const values: any[] = [];
        const placeholders: string[] = [];
        for (let i = 0; i < n; i++) {
            placeholders.push("(?, ?)");
            values.push(`name_${start + i}`, start + i);
        }
        await conn.query(
            `INSERT INTO benchmark_test (name, value) VALUES ${placeholders.join(",")}`,
            values,
        );
    }
}

/* ------------------------------------------------------------------ *
 * Clients
 *
 * All three use the *binary prepared-statement* protocol over a single
 * connection, so the comparison is driver-vs-driver and not
 * "pooled text query vs prepared statement".
 * ------------------------------------------------------------------ */

interface Client {
    exec: (sql: string, params: any[]) => Promise<unknown>;
    close: () => Promise<void>;
}

async function bunClient(): Promise<Client> {
    const sql = new SQL({
        adapter: "mysql",
        database: MARIADB_CONFIG.database,
        username: MARIADB_CONFIG.user,
        password: MARIADB_CONFIG.password,
        port: MARIADB_CONFIG.port,
        hostname: MARIADB_CONFIG.host,
        max: 1,
    });
    await sql`SELECT 1`;
    return {
        exec: (text, params) => sql.unsafe(text, params),
        close: async () => {
            await sql.close();
        },
    };
}

async function mariadbClient(): Promise<Client> {
    const conn = await mariadb.createConnection(MARIADB_CONFIG);
    return {
        exec: (text, params) => conn.execute(text, params),
        close: () => conn.end(),
    };
}

async function mysql2Client(): Promise<Client> {
    const conn = await mysql.createConnection(MARIADB_CONFIG);
    return {
        exec: (text, params) => conn.execute(text, params),
        close: () => conn.end(),
    };
}

const CLIENTS: { library: string; open: () => Promise<Client> }[] = [
    { library: "Bun SQL", open: bunClient },
    { library: "mariadb", open: mariadbClient },
    { library: "mysql2", open: mysql2Client },
];

/* ------------------------------------------------------------------ *
 * Workloads
 *
 * Every workload is deterministic: the operation index drives the
 * parameters, so all contenders touch exactly the same rows in exactly
 * the same order. No Math.random() inside the timed loop.
 * ------------------------------------------------------------------ */

interface Workload {
    operation: string;
    /** rows to seed before each round */
    seed: number;
    sql: string;
    params: (i: number) => any[];
}

const WORKLOADS: Workload[] = [
    {
        operation: "INSERT",
        seed: 0,
        sql: "INSERT INTO benchmark_test (name, value) VALUES (?, ?)",
        params: (i) => [`name_${i}`, i],
    },
    {
        operation: "SELECT",
        seed: SEED_ROWS,
        sql: "SELECT * FROM benchmark_test WHERE value = ? LIMIT 1",
        params: (i) => [i % SEED_ROWS],
    },
    {
        operation: "UPDATE",
        seed: SEED_ROWS,
        sql: "UPDATE benchmark_test SET value = ? WHERE id = ?",
        params: (i) => [i % SEED_ROWS, (i % SEED_ROWS) + 1],
    },
    {
        // Seeded with one row per iteration so every DELETE removes exactly
        // one row - otherwise most of the loop measures no-op deletes on an
        // already empty table.
        operation: "DELETE",
        seed: ITERATIONS,
        sql: "DELETE FROM benchmark_test WHERE id = ?",
        params: (i) => [i + 1],
    },
];

function contendersFor(w: Workload): Contender<Client>[] {
    return CLIENTS.map(({ library, open }) => ({
        library,
        setup: open,
        before: () => resetTable(w.seed),
        run: (client, i) => client.exec(w.sql, w.params(i)) as Promise<void>,
        teardown: (client) => client.close(),
    }));
}

export async function runMariadbBenchmarks() {
    console.log("\n🚀 Starting MariaDB/MySQL Benchmark...\n");
    console.log(
        `   ${ROUNDS} rounds x ${ITERATIONS.toLocaleString()} ops, interleaved, median reported\n`,
    );

    const results: BenchmarkResult[] = [];

    try {
        for (const w of WORKLOADS) {
            console.log(`📊 Running ${w.operation} tests...`);
            results.push(
                ...(await runContest(w.operation, contendersFor(w), {
                    iterations: ITERATIONS,
                    rounds: ROUNDS,
                })),
            );
        }

        printResults(results, "MariaDB/MySQL Benchmark Results");
        printStability(results, "MariaDB/MySQL");
        await saveResults(results, "mariadb");

        return results;
    } catch (error) {
        console.error("❌ MariaDB/MySQL benchmark error:", error);
        console.error("\nPlease check the following:");
        console.error("1. Make sure MariaDB/MySQL server is running");
        console.error("2. Check connection details in .env file");
        console.error("3. Make sure the specified database exists");
        throw error;
    } finally {
        if (admin) await admin.end().catch(() => {});
    }
}

// If run directly
if (import.meta.main) {
    runMariadbBenchmarks()
        .then(() => {
            console.log("\n✅ MariaDB/MySQL benchmark completed!");
            process.exit(0);
        })
        .catch((error) => {
            console.error("❌ Error:", error);
            process.exit(1);
        });
}
