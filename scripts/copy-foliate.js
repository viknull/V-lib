#!/usr/bin/env node

/**
 * Script to copy foliate-js from readest project
 * Usage: node scripts/copy-foliate.js
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const readestDir = path.join(rootDir, 'readest', 'foliate-js');
const targetDir = path.join(rootDir, 'foliate-js');

console.log('Copying foliate-js from readest project...');

if (!fs.existsSync(readestDir)) {
  console.error('Error: readest/foliate-js directory not found!');
  console.error('Make sure the readest project is in the parent directory.');
  process.exit(1);
}

// Remove existing directory if exists
if (fs.existsSync(targetDir)) {
  console.log('Removing existing foliate-js directory...');
  fs.rmSync(targetDir, { recursive: true, force: true });
}

// Copy directory
console.log('Copying foliate-js...');
fs.cpSync(readestDir, targetDir, { recursive: true, force: true });

console.log('✅ foliate-js copied successfully!');
console.log(`Location: ${targetDir}`);
