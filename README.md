# Bun API - Database Benchmark Suite

Test suite to compare Bun's native API with official client packages.

## 🚀 Quick Start

### Installation

```bash
bun install
```

### Run Benchmarks

```bash
# All benchmarks
bun run bench:all

# Individual benchmarks
bun run bench:sqlite   # SQLite (Bun vs sql.js)
bun run bench:mariadb  # MariaDB (Bun vs mariadb vs mysql2)
bun run bench:redis    # Redis (Bun vs redis vs memcached)

# Comparison benchmark
bun run bench:compare  # Bun SQLite (File) vs Bun Redis vs redis
```

## 📊 Tested Databases

1. **SQLite**: Bun SQLite API vs `sql.js` package
2. **MariaDB**: Bun SQL API vs `mariadb` vs `mysql2` packages
3. **Redis**: Bun Redis API vs `redis` vs `memcached` packages

# 📊 Benchmark Results @ MacBook Air M5 (Dec 19, 2026)

> **Test Environment:** MacBook Air M5 (Apple M5, Mac17,4), macOS 26.7.2 arm64
> **Test Date:** Dec 19, 2026 local (result files timestamped `2026-12-18T23:14:49Z` onward, UTC)
> **Runtime:** Bun 1.5.0 (Darwin arm64)
> **Method:** Three consecutive `bun run bench:all` runs (~26 s each); tables show the average ops/sec of the three runs. MariaDB numbers are the per-run median of 7 rounds × 2,000 ops, averaged over the three runs; SQLite (100,000 iterations/run) and Redis (10,000 iterations/run) are single passes per run. Memcached was started via `brew services` for these runs (it was stopped beforehand).
> **Result files:** `results/sqlite-2026-12-18T23-14-49-168Z.json`, `results/sqlite-2026-12-18T23-15-33-488Z.json`, `results/sqlite-2026-12-18T23-21-54-592Z.json`, `results/mariadb-2026-12-18T23-15-00-767Z.json`, `results/mariadb-2026-12-18T23-15-44-617Z.json`, `results/mariadb-2026-12-18T23-22-05-684Z.json`, `results/redis-2026-12-18T23-15-03-364Z.json`, `results/redis-2026-12-18T23-15-47-192Z.json`, `results/redis-2026-12-18T23-22-08-239Z.json`

---

## 🎯 Overview (Dec 2026 run)

Bun's native APIs were measured against the client libraries below.

- **SQLite is mixed this run:** Bun SQLite dominates SELECT, but the in-memory `sql.js` database is ahead on INSERT and DELETE, and UPDATE is near-level (`sql.js` +4%). (Bun uses a file-based WAL database; `sql.js` runs in memory — see the May notes and `benchmarks/sqlite.ts`.)
- **MariaDB is a Bun SQL vs `mariadb` tie:** every Bun-vs-`mariadb` gap is ≤ 1.1% (within measurement noise in the per-run stability reports), and both are clearly ahead of `mysql2`.
- **Redis:** Bun Redis leads all four operations, by 1.06x–1.19x over the `redis` package.

### 🗄️ SQLite Performance (Dec 2026)

| Operation | Bun SQLite | sql.js | Result |
|-----------|------------|--------|--------|
| **INSERT** | 65,944 ops/sec | 87,176 ops/sec | `sql.js` **1.32x faster** |
| **SELECT** | 119,268 ops/sec | 51,748 ops/sec | 🚀 **Bun 2.30x faster** |
| **UPDATE** | 102,535 ops/sec | 106,684 ops/sec | Near-tie (`sql.js` +4.0%) |
| **DELETE** | 41,206 ops/sec | 46,543 ops/sec | `sql.js` **1.13x faster** |

**Summary:** Unlike the May run below, where Bun SQLite won every operation, this run splits: a large Bun win on SELECT, `sql.js` ahead on INSERT/DELETE, and UPDATE near-level. Per-run values were tight (e.g. `sql.js` INSERT 86.6k/87.5k/87.4k across the three runs), so the split is not a single-run spike.

### 🐬 MariaDB Performance (Dec 2026)

| Operation | Bun SQL | mariadb | mysql2 | Result |
|-----------|---------|---------|--------|--------|
| **INSERT** | 34,169 ops/sec | 34,557 ops/sec | 25,560 ops/sec | Tie (`mariadb` +1.1%, noise range) |
| **SELECT** | 16,616 ops/sec | 16,630 ops/sec | 14,246 ops/sec | Tie Bun vs `mariadb` |
| **UPDATE** | 43,968 ops/sec | 44,396 ops/sec | 32,239 ops/sec | Tie (`mariadb` +1.0%, noise range) |
| **DELETE** | 35,111 ops/sec | 34,797 ops/sec | 27,321 ops/sec | Tie (Bun +0.9%, noise range) |

**Summary:** Bun SQL and the `mariadb` driver are effectively tied on all four operations; both beat `mysql2` by 1.17x–1.36x.

### 💾 Redis Performance (Dec 2026)

| Operation | Bun Redis | redis | memcached | Result |
|-----------|-----------|-------|-----------|--------|
| **Cache SET** | 59,368 ops/sec | 53,099 ops/sec | 49,460 ops/sec | ⚡ **Bun 1.12x** vs `redis`, 1.20x vs memcached |
| **Cache GET** | 67,331 ops/sec | 56,749 ops/sec | 50,854 ops/sec | 🚀 **Bun 1.19x** vs `redis`, 1.32x vs memcached |
| **Cache DEL** | 31,279 ops/sec | 28,088 ops/sec | 27,146 ops/sec | ⚡ **Bun 1.11x** vs `redis`, 1.15x vs memcached |
| **PUBLISH** | 60,721 ops/sec | 57,433 ops/sec | N/A | 🔹 **Bun 1.06x** vs `redis` |

**Summary:** Bun Redis leads every measured operation again, with the largest margins on GET.

---

# 📊 Benchmark Results @ MacBook Air M5 (May 14, 2026)

> **Test Environment:** MacBook Air M5
> **Test Date:** May 14, 2026
> **Runtime:** Bun v1.3.14 Rust rewrite (Darwin arm64)
> **Result Window:** Files generated at or after `2026-05-14T14:04:00Z`

---

## 🎯 Overview

This benchmark study compares Bun's native database APIs with common client packages. Results below use the latest post-14:04Z runs. SQLite and MariaDB are averaged from two runs; Redis uses the rerun after fixing the awaited `redis` GET call.

---

## 📈 Performance Comparisons

### 🗄️ SQLite Performance

Bun's native SQLite implementation demonstrates superior performance against the `sql.js` (WASM) library, especially in write-heavy operations.

| Operation | Bun SQLite | sql.js | Performance Gain |
|-----------|------------|--------|------------------|
| **INSERT** | 68,265 ops/sec | 48,177 ops/sec | 🚀 **1.42x faster** |
| **SELECT** | 61,210 ops/sec | 43,646 ops/sec | ⚡ **1.40x faster** |
| **UPDATE** | 108,588 ops/sec | 57,237 ops/sec | 🔥 **1.90x faster** |
| **DELETE** | 43,531 ops/sec | 25,879 ops/sec | 💨 **1.68x faster** |

**Summary:** Bun SQLite remains faster than `sql.js` across all operations, with the largest advantage in UPDATE throughput.

---

### 💾 Redis Performance

Bun's native Redis client is compared against the popular `redis` package and `memcached`.

| Operation | Bun Redis | redis | memcached | Performance Gain |
|-----------|-----------|-------|-----------|------------------|
| **Cache SET** | 51,207 ops/sec | 46,339 ops/sec | 47,116 ops/sec | ⚡ **1.09x faster** |
| **Cache GET** | 60,996 ops/sec | 48,090 ops/sec | 50,220 ops/sec | 🔹 **1.21x faster** |
| **Cache DEL** | 27,532 ops/sec | 25,525 ops/sec | 26,361 ops/sec | 🔹 **1.04x faster** |
| **PUBLISH** | 60,328 ops/sec | 49,404 ops/sec | N/A | 🔹 **1.22x faster** |

**Summary:** Bun Redis leads all measured Redis operations in the corrected run, with the biggest advantage in GET and PUBLISH.

---

### 🐬 MariaDB Performance

Comparison between Bun's native SQL API, `mariadb` driver, and `mysql2` driver.

| Operation | Bun SQL | mysql2 | mariadb | Performance |
|-----------|---------|--------|---------|-------------|
| **INSERT** | 13,545 ops/sec | 11,220 ops/sec | 13,342 ops/sec | ✅ **1.02x faster** |
| **SELECT** | 15,598 ops/sec | 12,608 ops/sec | 15,106 ops/sec | ⚡ **1.03x faster** |
| **UPDATE** | 12,710 ops/sec | 11,261 ops/sec | 12,988 ops/sec | `mariadb` +2.2% |
| **DELETE** | 32,600 ops/sec | 23,254 ops/sec | 32,609 ops/sec | Tie |

**Summary:** Bun SQL is effectively neck-and-neck with the `mariadb` driver in these local MariaDB tests, while both are ahead of `mysql2`.

---

## 🦀 Bun 1.3.14 Rust Rewrite vs Pre-14:04Z Zig Runs

Today's result files before `2026-05-14T14:04:00Z` are treated as the pre-update Zig baseline. The table below compares Bun-native libraries only, using average ops/sec.

| Area | Operation | Pre-14:04Z | Bun 1.3.14 | Change |
|------|-----------|------------|------------|--------|
| SQLite | INSERT | 66,900 | 68,265 | +2.0% |
| SQLite | SELECT | 67,170 | 61,210 | -8.9% |
| SQLite | UPDATE | 105,882 | 108,588 | +2.6% |
| SQLite | DELETE | 43,420 | 43,531 | +0.3% |
| Redis | SET | 52,976 | 51,207 | -3.3% |
| Redis | GET | 61,708 | 60,996 | -1.2% |
| Redis | DEL | 30,166 | 27,532 | -8.7% |
| Redis | PUBLISH | 61,058 | 60,328 | -1.2% |
| MariaDB | INSERT | 15,165 | 13,545 | -10.7% |
| MariaDB | SELECT | 15,265 | 15,598 | +2.2% |
| MariaDB | UPDATE | 14,229 | 12,710 | -10.7% |
| MariaDB | DELETE | 32,811 | 32,600 | -0.6% |

**Summary:** The Rust rewrite is broadly stable against the pre-update runs. SQLite write/update improved slightly, Redis stayed mostly flat, and MariaDB INSERT/UPDATE regressed in this local sample.

---

## 📝 Notes

- **SQLite**: Tested with 100,000 iterations using file-based DB with WAL mode enabled.
- **MariaDB/Redis**: Tested with 10,000 iterations against local instances.
- **Hardware**: MacBook Air M5.
- **Post-update data source**: `results/*-2026-05-14T14:04:00Z` and newer.
- **Pre-update comparison source**: today's result files before `2026-05-14T14:04:00Z`.
- Results reflect average values over the matching result files.

---
