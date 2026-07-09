"""Временный скрипт для изучения структуры БД flibusta и libgen на MySQL"""
import pymysql

conn = pymysql.connect(
    host='192.168.1.73',
    user='root',
    password='masterkey',
    charset='utf8mb4'
)
cursor = conn.cursor()

for db_name in ['flibusta', 'libgen']:
    print(f"\n{'='*60}")
    print(f"БАЗА: {db_name}")
    print('='*60)
    
    try:
        cursor.execute(f"SHOW TABLES FROM {db_name}")
        tables = [row[0] for row in cursor.fetchall()]
        print(f"Таблицы ({len(tables)}): {', '.join(tables)}")
        
        for table in tables:
            cursor.execute(f"SHOW COLUMNS FROM {db_name}.{table}")
            columns = cursor.fetchall()
            print(f"\n  --- {table} ---")
            for col in columns:
                print(f"    {col[0]:30s} {col[1]:20s} {'NULL' if col[2] == 'YES' else 'NOT NULL':8s}")
            
            # Пример данных
            cursor.execute(f"SELECT * FROM {db_name}.{table} LIMIT 1")
            row = cursor.fetchone()
            if row:
                print(f"    Пример:")
                for i, col in enumerate(columns):
                    val = str(row[i])[:50] if row[i] is not None else 'NULL'
                    print(f"      {col[0]:30s} = {val}")
    
    except Exception as e:
        print(f"  ОШИБКА: {e}")

conn.close()
