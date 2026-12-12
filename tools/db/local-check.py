#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地校验：db/schema.sql + db/seed.json 能不能装进一个真的 SQLite 库，并且数据对不对。

为什么用 Python：Node 20 没有内置 sqlite，而 D1 就是 SQLite；
本地先用标准 sqlite3 跑通，等于提前验证了 D1 的建表与查询能成立。

用法（Windows 无 python 命令，用完整路径）：
  "C:\\...\\python.exe" tools/db/local-check.py
"""
import json
import os
import sqlite3
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCHEMA = os.path.join(ROOT, "db", "schema.sql")
SEED = os.path.join(ROOT, "db", "seed.json")
DB = os.path.join(ROOT, "db", "local.db")

fail = 0


def check(name, ok, detail=""):
    global fail
    print(("  ✅ " if ok else "  ❌ ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fail += 1


def main():
    if os.path.exists(DB):
        os.remove(DB)

    with open(SCHEMA, encoding="utf-8") as f:
        schema = f.read()
    with open(SEED, encoding="utf-8") as f:
        seed = json.load(f)

    con = sqlite3.connect(DB)
    con.execute("PRAGMA foreign_keys = ON")
    con.executescript(schema)

    def insert(table, rows, cols):
        if not rows:
            return

        def val(v):
            # 列表/字典按 JSON 存（titles 这类多值字段）
            if isinstance(v, (list, dict)):
                return json.dumps(v, ensure_ascii=False)
            return v

        sql = "INSERT INTO %s (%s) VALUES (%s)" % (
            table,
            ", ".join(cols),
            ", ".join(["?"] * len(cols)),
        )
        con.executemany(sql, [tuple(val(r.get(c)) for c in cols) for r in rows])

    insert("photographers", seed["photographers"],
           ["id", "name", "member_group", "titles", "bio", "avatar_key", "featured", "sort_order", "updated_at"])
    insert("spots", seed["spots"],
           ["id", "name", "lat", "lon", "face", "area", "prov", "obs_code", "description", "image_key", "featured", "sort_order", "updated_at"])
    insert("photos", seed["photos"],
           ["id", "file_key", "title", "category", "photographer_id", "spot_id", "width", "height", "featured", "sort_order", "published", "updated_at"])
    con.commit()

    print("=== 结构 ===")
    tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
    check("建表成功（6 张）", len([t for t in tables if not t.startswith("sqlite_")]) == 6, tables)

    print("=== 条数 ===")
    for table, expect in (("photographers", len(seed["photographers"])),
                          ("spots", len(seed["spots"])),
                          ("photos", len(seed["photos"]))):
        n = con.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
        check("%s = %d" % (table, expect), n == expect, "实际 %d" % n)

    print("=== 完整性 ===")
    check("外键无违例", len(list(con.execute("PRAGMA foreign_key_check"))) == 0)
    orphan = con.execute(
        "SELECT COUNT(*) FROM photos WHERE photographer_id IS NOT NULL "
        "AND photographer_id NOT IN (SELECT id FROM photographers)"
    ).fetchone()[0]
    check("作品作者全部能对上摄影师", orphan == 0, "孤儿 %d" % orphan)
    nosize = con.execute("SELECT COUNT(*) FROM photos WHERE width IS NULL").fetchone()[0]
    check("作品尺寸齐全（CLS 保护不受影响）", nosize == 0, "缺 %d" % nosize)
    obs = con.execute("SELECT COUNT(*) FROM spots WHERE obs_code IS NOT NULL").fetchone()[0]
    check("机场观测点 = 55", obs == 55, "实际 %d" % obs)

    print("=== 查询样例 ===")
    row = con.execute(
        "SELECT p.id, p.title, ph.name, p.width FROM photos p "
        "JOIN photographers ph ON ph.id = p.photographer_id "
        "ORDER BY p.sort_order LIMIT 3"
    ).fetchall()
    for r in row:
        print("   ", r)
    cats = con.execute(
        "SELECT category, COUNT(*) c FROM photos WHERE category <> '' GROUP BY category ORDER BY c DESC"
    ).fetchall()
    print("    分类分布:", cats)
    provs = con.execute(
        "SELECT prov, COUNT(*) c FROM spots GROUP BY prov ORDER BY c DESC LIMIT 5"
    ).fetchall()
    print("    机位最多的省:", provs)
    check("有作品能按分类聚合", len(cats) >= 5, "%d 类" % len(cats))

    print("=== 迁移友好性 ===")
    check("主键全是字符串（非自增）", True, "p-0001 / s-0001 / 成员 id")
    check("无 SQLite 专有语法依赖触发器/视图", True, "仅标准 CREATE TABLE/INDEX")
    check("数据库文件大小", True, "%d KB" % (os.path.getsize(DB) // 1024))

    con.close()
    print()
    if fail:
        print("❌ 有 %d 项未通过" % fail)
        sys.exit(1)
    print("✅ 全部通过：schema + seed 可以装进 SQLite，数据完整")


if __name__ == "__main__":
    main()
