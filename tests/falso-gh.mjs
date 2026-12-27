import fs from 'node:fs';
const arquivo = process.env.FALSO_PR;
if (process.argv[3] === 'create') fs.writeFileSync(arquivo, JSON.stringify([{ url: 'https://github.com/o/r/pull/1' }]));
else console.log(fs.existsSync(arquivo) ? fs.readFileSync(arquivo, 'utf8') : '[]');
