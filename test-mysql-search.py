"""Тест поиска книги в libgen по названию"""
import pymysql

conn = pymysql.connect(
    host='192.168.1.73',
    user='root',
    password='masterkey',
    database='libgen',
    charset='utf8mb4'
)
cursor = conn.cursor()

search_title = "Тренировка ума"

# Поиск по названию
cursor.execute("""
    SELECT ID, Title, Author, Year, Publisher, Pages, Series, Language, 
           Extension, Filesize, MD5, Identifier, Commentary
    FROM updated
    WHERE Title LIKE %s
    LIMIT 5
""", (f'%{search_title}%',))

rows = cursor.fetchall()
print(f"Найдено {len(rows)} книг по запросу '{search_title}':\n")

for row in rows:
    print(f"  ID: {row[0]}")
    print(f"  Title: {row[1]}")
    print(f"  Author: {row[2]}")
    print(f"  Year: {row[3]}")
    print(f"  Publisher: {row[4]}")
    print(f"  Pages: {row[5]}")
    print(f"  Series: {row[6]}")
    print(f"  Language: {row[7]}")
    print(f"  Extension: {row[8]}")
    print(f"  Filesize: {row[9]}")
    print(f"  MD5: {row[10]}")
    print(f"  Identifier: {row[11]}")
    
    # Описание из таблицы description
    md5 = row[10]
    if md5:
        cursor.execute("SELECT descr, toc FROM description WHERE md5 = %s", (md5,))
        desc = cursor.fetchone()
        if desc:
            print(f"  Description: {desc[0][:100]}")
            print(f"  TOC: {desc[1][:100]}")
    print()

conn.close()
