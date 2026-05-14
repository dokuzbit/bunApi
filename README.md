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
