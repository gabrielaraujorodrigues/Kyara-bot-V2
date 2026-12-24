// 👁️ KYARA VISÃO
// Diz se uma foto mostra uma pessoa de verdade, um desenho/anime ou outra coisa.
// Roda dentro do próprio bot, sem chave e sem site externo:
//  - desenho/anime: o mesmo detector da guardiã (nsfwjs)
//  - pessoa: detector de objetos (coco-ssd)

import { carregarModelo } from './kyaraGuardiao.js';

// Limites (0 a 1). Aumente "desenho" se fotos reais com filtro forem barradas.
export const LIMITES_FOTO = { desenho: 0.65, pessoa: 0.35 };

/** Regra pura: decide o tipo da foto a partir das notas dos detectores. */
export function decidirTipoFoto({ notas, pessoa = 0, detectorDePessoa = true }, limites = LIMITES_FOTO) {
  const desenho = (notas?.drawing || 0) + (notas?.hentai || 0);
  if (desenho >= limites.desenho) return 'desenho';
  // Sem o detector de pessoa, só dá para barrar desenho.
  if (!detectorDePessoa) return 'humano';
  return pessoa >= limites.pessoa ? 'humano' : 'outro';
}

let detectorPromise = null;
async function carregarDetectorDePessoa() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const coco = await import('@tensorflow-models/coco-ssd');
      const carregar = coco.load || coco.default?.load;
      const detector = await carregar({ base: 'lite_mobilenet_v2' });
      console.log('[VISÃO] Detector de pessoa carregado.');
      return detector;
    })().catch((error) => {
      // Permite tentar de novo depois de um minuto.
      setTimeout(() => { detectorPromise = null; }, 60000).unref?.();
      throw error;
    });
  }
  return detectorPromise;
}

/**
 * Analisa a foto e devolve { tipo: 'humano' | 'desenho' | 'outro', notas, pessoa }.
 * Lança erro quando a imagem não pode ser analisada.
 */
export async function classificarFoto(buffer) {
  const { tf, modelo, sharp } = await carregarModelo();

  const pequeno = await sharp(buffer)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize(224, 224, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const t1 = tf.tensor3d(new Uint8Array(pequeno.data), [224, 224, 3], 'int32');
  const notas = {};
  try {
    for (const item of await modelo.classify(t1)) notas[item.className.toLowerCase()] = item.probability;
  } finally {
    t1.dispose();
  }

  let pessoa = 0;
  let detectorDePessoa = true;
  try {
    const detector = await carregarDetectorDePessoa();
    const medio = await sharp(buffer)
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(320, 320, { fit: 'inside' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const t2 = tf.tensor3d(new Uint8Array(medio.data), [medio.info.height, medio.info.width, 3], 'int32');
    try {
      const achados = await detector.detect(t2, 10, 0.3);
      pessoa = Math.max(0, ...achados.filter((a) => a.class === 'person').map((a) => a.score));
    } finally {
      t2.dispose();
    }
  } catch (error) {
    detectorDePessoa = false;
    console.warn('[VISÃO] Detector de pessoa indisponível:', String(error?.message || error).slice(0, 150));
  }

  return { tipo: decidirTipoFoto({ notas, pessoa, detectorDePessoa }), notas, pessoa, detectorDePessoa };
}
