const path = require('node:path');
const inject = require('./inject.cjs');

inject('troubleshooting', ['issues', 'troubleshooting'], () => [
  `도구: node "${path.join(__dirname, '../scripts/dcp.cjs')}"`,
  `템플릿: ${path.join(__dirname, '../skills/troubleshooting/template.md')}`,
].join('\n'));
