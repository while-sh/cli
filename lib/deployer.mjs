// wh deploy : envoie les sources du dossier à while en flux (tar.gz, application/gzip) et suit la mise en ligne jusqu'au
// bout, par l'attente de l'API (?wait=60) : aucune relecture toutes les quelques secondes. Le jeton : WHILE_TOKEN, un
// jeton d'API de l'organisation avec la portée deploy (la connexion du poste, wh login, ne sert que le mode dev).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { adresseWhile } from './compte.mjs';

/** Ce que l'archive laisse de côté, comme la commande que donne upload_source. */
export const EXCLUS = ['node_modules', '.git', '.venv', 'dist'];
/** Une version aboutie : plus rien à suivre. */
const ABOUTIES = new Set(['active', 'failed', 'rolled_back', 'skipped', 'superseded']);

/** Le projet du dossier : --project, sinon le champ project de son while.yaml. */
export function projetDuDossier(dossier, projet) {
  if (projet) return projet;
  const f = join(dossier, 'while.yaml');
  if (!existsSync(f)) return null;
  const m = /^project:\s*["']?([a-z0-9][a-z0-9-]{0,62})["']?\s*$/m.exec(readFileSync(f, 'utf8'));
  return m ? m[1] : null;
}

async function appeler(methode, chemin, jeton, corps) {
  const r = await fetch(`${adresseWhile()}${chemin}`, {
    method: methode,
    headers: { authorization: `Bearer ${jeton}`, accept: 'application/json', ...(corps ? { 'content-type': 'application/gzip' } : {}) },
    ...(corps ? { body: corps, duplex: 'half' } : {}),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${json.title ?? `HTTP ${r.status}`}${json.detail ? ` : ${json.detail}` : ''}`);
  return json;
}

/**
 * Envoie et suit. stdout : l'état final (JSON avec --json) ; stderr : chaque étape. 0 si la version est en ligne, 1 sinon
 * (en échec, ou en attente d'une validation : la réponse dit laquelle).
 */
export async function deployer({ sortie, dire, projet, env = 'production', dossier = '.', json = false, attendre = true }) {
  const jeton = process.env.WHILE_TOKEN;
  if (!jeton) {
    dire('WHILE_TOKEN : un jeton d\'API de l\'organisation, portée deploy (console › Agents › Jetons). wh login ne sert que le mode dev.');
    return 1;
  }
  const racine = resolve(dossier);
  const slug = projetDuDossier(racine, projet);
  if (!slug) { dire('--project <slug>, ou un while.yaml avec son champ project dans le dossier'); return 1; }
  const tar = spawn('tar', ['-czf', '-', ...EXCLUS.map((x) => `--exclude=${x}`), '.'], { cwd: racine, stdio: ['ignore', 'pipe', 'inherit'] });
  const fin = new Promise((ok) => tar.once('close', ok));
  dire(`envoi des sources de ${racine} vers ${slug}/${env}`);
  let r = await appeler('POST', `/v1/projects/${slug}/environments/${env}/deploy${attendre ? '?wait=60' : ''}`, jeton, Readable.toWeb(tar.stdout));
  if (await fin !== 0) { dire('tar a échoué : rien de plus n\'est suivi'); return 1; }
  dire(`version ${r.release} : ${r.status}`);
  while (attendre && r.next && !ABOUTIES.has(r.status)) {
    // next : le chemin à lire par un GET (« GET <chemin> » aussi, la forme d'avant).
    const suivant = await appeler('GET', String(r.next).replace(/^GET\s+/, ''), jeton);
    if (suivant.status !== r.status) dire(`version ${r.release} : ${suivant.status}`);
    r = { ...r, ...suivant, release: suivant.release ?? r.release };
  }
  // Aboutie sans sa cause dans la dernière réponse : la version, relue une fois, la dit.
  if (attendre && r.status !== 'active' && !r.error && r.release) {
    const v = await appeler('GET', `/v1/projects/${slug}/environments/${env}/releases/${r.release}`, jeton).catch(() => null);
    if (v?.error) r = { ...r, error: v.error };
  }
  sortie(json ? JSON.stringify(r) : `${slug}/${env} : version ${r.release}, ${r.status}${r.error ? ` (${r.error})` : ''}`);
  return r.status === 'active' || !attendre ? 0 : 1;
}
