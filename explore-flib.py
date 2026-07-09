"""Изучение структуры БД flib на MySQL"""
import pymysql

conn = pymysql.connect(
    host='192.168.1.73',
    user='root',
    password='masterkey',
    charset='utf8mb4'
)
cursor = conn.cursor()

cursor.execute("SHOW DATABASES LIKE 'flib%'")
dbs = [row[0] for row in cursor.fetchall()]
print(f"Найдены БД: {dbs}")

for db_name in dbs:
    print(f"\n{'='*60}")
    print(f"БАЗА: {db_name}")
    print('='*60)
    
    try:
        cursor.execute(f"SHOW TABLES FROM {db_name}")
        tables = [row[0] for row in cursor.fetchall()]
        print(f"Таблицы ({len(tables)}): {', '.join(tables)}")
        
        for table in tables[:5]:  # Первые 5 таблиц
            cursor.execute(f"SHOW COLUMNS FROM {db_name}.{table}")
            columns = cursor.fetchall()
            col_names = [c[0] for c in columns]
            print(f"\n  --- {table} ({len(columns)} колонок) ---")
            print(f"  Колонки: {', '.join(col_names)}")
            
            # Пример данных
            cursor.execute(f"SELECT COUNT(*) FROM {db_name}.{table}")
            count = cursor.fetchone()[0]
            print(f"  Записей: {count}")
            
            if count > 0:
                cursor.execute(f"SELECT * FROM {db_name}.{table} LIMIT 1")
                row = cursor.fetchone()
                print(f"  Пример:")
                for i, col in enumerate(columns):
                    val = str(row[i])[:60] if row[i] is not None else 'NULL'
                    print(f"    {col[0]:25s} = {val}")
    
    except Exception as e:
        print(f"  ОШИБКА: {e}")

conn.close()
