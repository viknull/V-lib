console.log('JWT_SECRET from env:', process.env.JWT_SECRET);
console.log('JWT_SECRET fallback:', 'book-lib-dev-secret-key-change-in-production-2024');
console.log('Using:', process.env.JWT_SECRET || 'book-lib-dev-secret-key-change-in-production-2024');
