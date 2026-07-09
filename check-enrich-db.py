import sqlite3
import json

db_path = 'data/test6/zlib_metadata/zlib_enrichment.db'
conn = sqlite3.connect(db_path)
conn.row_factory = sqlite3.Row

# Schema
print("=== SCHEMA ===")
cursor = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='enrichment_results'")
for row in cursor:
    print(row[0])

# Stats
print("\n=== STATS ===")
cursor = conn.execute("SELECT COUNT(*) as cnt FROM enrichment_results")
print(f"Total records: {cursor.fetchone()['cnt']}")

# Sample data
print("\n=== SAMPLE RECORDS ===")
cursor = conn.execute("SELECT * FROM enrichment_results LIMIT 2")
for row in cursor:
    print(f"\n--- Book ID: {row['book_id']} ---")
    print(f"  book_file: {row['book_file']}")
    print(f"  original_title: {row['original_title']}")
    print(f"  zlib_title: {row['zlib_title']}")
    print(f"  zlib_author: {row['zlib_author']}")
    print(f"  zlib_isbn: {row['zlib_isbn']}")
    print(f"  zlib_publisher: {row['zlib_publisher']}")
    print(f"  zlib_year: {row['zlib_year']}")
    print(f"  zlib_language: {row['zlib_language']}")
    print(f"  zlib_extension: {row['zlib_extension']}")
    print(f"  zlib_filesize: {row['zlib_filesize']}")
    print(f"  zlib_rating: {row['zlib_rating']}")
    print(f"  zlib_quality: {row['zlib_quality']}")
    print(f"  zlib_cover_url: {row['zlib_cover_url']}")
    print(f"  detail_description: {row['detail_description'][:100] if row['detail_description'] else 'None'}...")
    print(f"  detail_category: {row['detail_category']}")
    print(f"  detail_pages: {row['detail_pages']}")
    print(f"  detail_tags: {row['detail_tags']}")
    print(f"  detail_keywords: {row['detail_keywords']}")
    print(f"  search_status: {row['search_status']}")
    print(f"  retry_count: {row['retry_count']}")
    print(f"  created_at: {row['created_at']}")

conn.close()
