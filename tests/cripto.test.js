// Abre o pacote cifrado e compactado pelo MAPI (radar_app.montar_pacote, tests/fixtures/pacote.json, dados inventados) com a
// credencial como o HUB guarda no aparelho (CryptoKey não extraível derivada da chave com o salt do HUB).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const K = require('../cripto.js');
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pacote.json'), 'utf8'));
const S = crypto.subtle, enc = new TextEncoder();
const norm = c => String(c || '').normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toUpperCase();   // normCodigo do HUB

async function credDoHub(chave = fx.hub.chave, salt = fx.hub.salt, mat = fx.hub.matricula) {
  const base = await S.importKey('raw', enc.encode(norm(chave)), 'PBKDF2', false, ['deriveKey']);
  const k = await S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(fx.hub.salt, 'base64'), iterations: fx.hub.iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const id = Buffer.from(await S.digest('SHA-256', enc.encode('hub:' + mat))).toString('hex');
  return { id, matricula: mat, chave: k, salt };
}

test('abre (descompacta) o conteúdo com a credencial do HUB', async () => {
  assert.strictEqual(fx.pacote.dados.z, 1);
  const r = await K.abrir(fx.pacote, await credDoHub());
  assert.deepStrictEqual(r, fx.esperado);
  assert.strictEqual(r.v, 1);
});

test('nada legível no pacote publicado', () => {
  const t = JSON.stringify(fx.pacote);
  for (const s of ['OLT-SU103', 'CURITIBA', 'SUL-CL1', 'GERAL']) assert.ok(!t.includes(s), s);
});

test('sem o app no perfil, chave trocada ou errada: sem_acesso', async () => {
  const outra = await K.abrir(fx.pacote, await credDoHub(fx.hub.chave, fx.hub.salt, 'B0002')).catch(e => e);
  assert.strictEqual(outra.code, 'sem_acesso');
  assert.match(outra.message, /Radar CO/);
  const salt = await K.abrir(fx.pacote, await credDoHub(fx.hub.chave, 'b3V0cm8tc2FsdC0xNmJ5dA==')).catch(e => e);
  assert.strictEqual(salt.code, 'sem_acesso');
  const errada = await K.abrir(fx.pacote, await credDoHub('outra-chave')).catch(e => e);
  assert.strictEqual(errada.code, 'sem_acesso');
});

test('formato desconhecido e dados adulterados são recusados', async () => {
  const outroApp = Object.assign({}, fx.pacote, { app: 'co-nexus' });
  assert.strictEqual((await K.abrir(outroApp, await credDoHub()).catch(e => e)).code, 'formato');
  const adulterado = JSON.parse(JSON.stringify(fx.pacote));
  const ct = Buffer.from(adulterado.dados.ct, 'base64'); ct[10] ^= 1; adulterado.dados.ct = ct.toString('base64');
  assert.strictEqual((await K.abrir(adulterado, await credDoHub()).catch(e => e)).code, 'corrompido');
});
