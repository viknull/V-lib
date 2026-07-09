import sqlite3

db_path = 'data/test6/zlib_metadata/zlib_enrichment.db'
conn = sqlite3.connect(db_path)
conn.row_factory = sqlite3.Row

# Проверяем последние 5 книг
cursor = conn.execute("""
    SELECT book_id, original_title, detail_description, detail_category, zlib_year, zlib_publisher
    FROM enrichment_results 
    ORDER BY id DESC
    LIMIT 5
""")
rows = cursor.fetchall()
print("=== Последние 5 записей ===")
for row in rows:
    desc = row['detail_description']
    print(f"\n#{row['book_id']}: {row['original_title'][:50]}")
    print(f"  description: {desc[:120] if desc else 'None'}...")
    print(f"  category: {row['detail_category']}")
    print(f"  year: {row['zlib_year']}")
    print(f"  publisher: {row['zlib_publisher']}")

# Проверяем все записи с description
cursor = conn.execute("""
    SELECT COUNT(*) as cnt FROM enrichment_results 
    WHERE detail_description IS NOT NULL AND detail_description != ''
""")
count = cursor.fetchone()['cnt']
print(f"\n\nВсего записей с description: {count}")

conn.close()
