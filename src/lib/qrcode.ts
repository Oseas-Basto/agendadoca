/**
 * Gerador de QR code (modo byte, correção de erro nível M, versões 1 a 10), sem dependências.
 * Segue o padrão ISO/IEC 18004 (mesmo algoritmo da biblioteca qrcodegen, de Nayuki).
 * Suficiente para códigos curtos como "AG-1234" ou um link.
 */

// Correção nível M, versões 1..10
const ECC_POR_BLOCO = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCOS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMATO_M = 0; // bits de nível de correção M

function modulosDeDados(ver: number): number {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

function capacidade(ver: number): number {
  return Math.floor(modulosDeDados(ver) / 8) - ECC_POR_BLOCO[ver - 1] * BLOCOS[ver - 1];
}

function mulGF(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function divisorRS(grau: number): number[] {
  const r = new Array<number>(grau).fill(0);
  r[grau - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grau; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = mulGF(r[j], raiz);
      if (j + 1 < r.length) r[j] ^= r[j + 1];
    }
    raiz = mulGF(raiz, 0x02);
  }
  return r;
}

function restoRS(dados: number[], divisor: number[]): number[] {
  const r = new Array<number>(divisor.length).fill(0);
  for (const b of dados) {
    const fator = b ^ (r.shift() as number);
    r.push(0);
    divisor.forEach((c, i) => (r[i] ^= mulGF(c, fator)));
  }
  return r;
}

function posicoesAlinhamento(ver: number, tamanho: number): number[] {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const passo = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const r = [6];
  for (let pos = tamanho - 7; r.length < n; pos -= passo) r.splice(1, 0, pos);
  return r;
}

function bit(x: number, i: number): boolean {
  return ((x >>> i) & 1) !== 0;
}

export type MatrizQR = { tamanho: number; modulos: boolean[][] };

/** Monta a matriz do QR code do texto (UTF-8). */
export function gerarQR(texto: string): MatrizQR {
  const bytes = Array.from(new TextEncoder().encode(texto));
  let ver = 1;
  while (ver <= 10 && bytes.length + 2 + (ver >= 10 ? 1 : 0) > capacidade(ver)) ver++;
  if (ver > 10) throw new Error("Texto longo demais para o QR code.");

  // Fluxo de bits: modo byte (0100) + tamanho + dados + terminador + preenchimento
  const bits: number[] = [];
  const poe = (valor: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1);
  };
  poe(0b0100, 4);
  poe(bytes.length, ver >= 10 ? 16 : 8);
  bytes.forEach((b) => poe(b, 8));
  const capBits = capacidade(ver) * 8;
  poe(0, Math.min(4, capBits - bits.length));
  poe(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) poe(pad, 8);
  const dados: number[] = [];
  for (let i = 0; i < bits.length; i += 8) dados.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  // Blocos com correção de erro, intercalados
  const nBlocos = BLOCOS[ver - 1];
  const eccLen = ECC_POR_BLOCO[ver - 1];
  const brutos = Math.floor(modulosDeDados(ver) / 8);
  const nCurtos = nBlocos - (brutos % nBlocos);
  const tamCurto = Math.floor(brutos / nBlocos);
  const divisor = divisorRS(eccLen);
  const blocos: number[][] = [];
  for (let i = 0, k = 0; i < nBlocos; i++) {
    const dat = dados.slice(k, k + tamCurto - eccLen + (i < nCurtos ? 0 : 1));
    k += dat.length;
    const ecc = restoRS(dat, divisor);
    if (i < nCurtos) dat.push(0); // marcador, pulado na intercalação
    blocos.push(dat.concat(ecc));
  }
  const final: number[] = [];
  for (let i = 0; i < blocos[0].length; i++) {
    blocos.forEach((b, j) => {
      if (i !== tamCurto - eccLen || j >= nCurtos) final.push(b[i]);
    });
  }

  // Padrões fixos
  const tamanho = ver * 4 + 17;
  const mod: boolean[][] = Array.from({ length: tamanho }, () => new Array<boolean>(tamanho).fill(false));
  const fixo: boolean[][] = Array.from({ length: tamanho }, () => new Array<boolean>(tamanho).fill(false));
  const marca = (x: number, y: number, escuro: boolean) => {
    mod[y][x] = escuro;
    fixo[y][x] = true;
  };
  for (let i = 0; i < tamanho; i++) {
    marca(6, i, i % 2 === 0);
    marca(i, 6, i % 2 === 0);
  }
  const localizador = (x: number, y: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < tamanho && yy >= 0 && yy < tamanho) marca(xx, yy, d !== 2 && d !== 4);
      }
  };
  localizador(3, 3);
  localizador(tamanho - 4, 3);
  localizador(3, tamanho - 4);
  const al = posicoesAlinhamento(ver, tamanho);
  al.forEach((ax, i) =>
    al.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) marca(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );

  const formato = (mascara: number) => {
    const d = (FORMATO_M << 3) | mascara;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412;
    for (let i = 0; i <= 5; i++) marca(8, i, bit(b, i));
    marca(8, 7, bit(b, 6));
    marca(8, 8, bit(b, 7));
    marca(7, 8, bit(b, 8));
    for (let i = 9; i < 15; i++) marca(14 - i, 8, bit(b, i));
    for (let i = 0; i < 8; i++) marca(tamanho - 1 - i, 8, bit(b, i));
    for (let i = 8; i < 15; i++) marca(8, tamanho - 15 + i, bit(b, i));
    marca(8, tamanho - 8, true);
  };
  formato(0); // reserva a área (redesenhada depois com a máscara escolhida)
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const b = (ver << 12) | r;
    for (let i = 0; i < 18; i++) {
      const a = tamanho - 11 + (i % 3);
      const c = Math.floor(i / 3);
      marca(a, c, bit(b, i));
      marca(c, a, bit(b, i));
    }
  }

  // Dados em zigue-zague
  let i = 0;
  for (let dir = tamanho - 1; dir >= 1; dir -= 2) {
    if (dir === 6) dir = 5;
    for (let v = 0; v < tamanho; v++)
      for (let j = 0; j < 2; j++) {
        const x = dir - j;
        const subindo = ((dir + 1) & 2) === 0;
        const y = subindo ? tamanho - 1 - v : v;
        if (!fixo[y][x] && i < final.length * 8) {
          mod[y][x] = bit(final[i >>> 3], 7 - (i & 7));
          i++;
        }
      }
  }

  // Máscara: escolhe a de menor penalidade
  const mascaras: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const aplica = (m: number) => {
    for (let y = 0; y < tamanho; y++)
      for (let x = 0; x < tamanho; x++) if (!fixo[y][x] && mascaras[m](x, y)) mod[y][x] = !mod[y][x];
  };
  const penalidade = () => {
    let p = 0;
    for (let a = 0; a < tamanho; a++) {
      let corL = false;
      let corC = false;
      let runL = 0;
      let runC = 0;
      for (let b = 0; b < tamanho; b++) {
        if (mod[a][b] === corL) runL++;
        else {
          if (runL >= 5) p += runL - 2;
          corL = mod[a][b];
          runL = 1;
        }
        if (mod[b][a] === corC) runC++;
        else {
          if (runC >= 5) p += runC - 2;
          corC = mod[b][a];
          runC = 1;
        }
      }
      if (runL >= 5) p += runL - 2;
      if (runC >= 5) p += runC - 2;
    }
    for (let y = 0; y < tamanho - 1; y++)
      for (let x = 0; x < tamanho - 1; x++) {
        const c = mod[y][x];
        if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
      }
    const escuros = mod.reduce((s, linha) => s + linha.filter(Boolean).length, 0);
    const total = tamanho * tamanho;
    p += (Math.ceil(Math.abs(escuros * 20 - total * 10) / total) - 1) * 10;
    return p;
  };
  let melhor = 0;
  let menor = Infinity;
  for (let m = 0; m < 8; m++) {
    aplica(m);
    formato(m);
    const p = penalidade();
    if (p < menor) {
      menor = p;
      melhor = m;
    }
    aplica(m); // desfaz
  }
  aplica(melhor);
  formato(melhor);
  return { tamanho, modulos: mod };
}

/** Caminho SVG (um quadrado por módulo escuro), com margem de 4 módulos. */
export function caminhoSvgQR(qr: MatrizQR, margem = 4): { lado: number; d: string } {
  const partes: string[] = [];
  qr.modulos.forEach((linha, y) =>
    linha.forEach((escuro, x) => {
      if (escuro) partes.push(`M${x + margem} ${y + margem}h1v1h-1z`);
    }),
  );
  return { lado: qr.tamanho + margem * 2, d: partes.join("") };
}
