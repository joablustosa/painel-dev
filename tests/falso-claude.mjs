import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const entrada = fs.readFileSync(0, 'utf8');
if (!entrada.includes('$(calc)')) process.exit(9);
const fim = (result, is_error = false) => console.log(JSON.stringify({ result, is_error }));
const modo = process.env.FALSO_MODO;
if (modo === 'bloqueado') fim('BLOQUEADO: preciso da chave X');
else if (modo === 'erro') fim('limite de uso atingido', true);
else if (modo === 'sem-commit') fim('nada a fazer');
else {
  fs.writeFileSync('novo.txt', 'n');
  execFileSync('git', ['add', '.']);
  execFileSync('git', ['commit', '-qm', 'feat: novo']);
  fim('Pronto.');
}
