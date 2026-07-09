const fs = require('fs');
const lines = fs.readFileSync('c:\\src\\v\\book-lib\\covers.txt', 'utf8').split('\n').filter(l => l.trim());
console.log(`Обложек в covers.txt: ${lines.length}`);
