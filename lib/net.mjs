// wh net … : While Private Network. wh lance wh-net, son outil (un binaire natif, installé à part), à la manière des
// sous-commandes externes de git : les arguments lui sont passés tels quels, il écrit lui-même sur stdout et stderr
// (préfixe « wh net: »), et son code de sortie devient celui de wh. wh-net reste utilisable seul : wh-net status ⇔
// wh net status. WHILE_NET_BIN désigne un wh-net hors du PATH.
//
// wh cherche wh-net lui-même dans le PATH, et lance le chemin absolu trouvé. spawnSync('wh-net') sans shell passerait
// par la recherche de libuv, qui sous Windows regarde le dossier courant avant le PATH (wh-net.com, wh-net.exe) : un
// wh-net.exe posé dans un dépôt cloné aurait été lancé à la place du client installé, avec les arguments de wh net
// (le jeton d'enrôlement de wh net enroll --token…) et la session du tunnel. Même faille que la CVE-2022-24765 de
// Git pour Windows. Ici le dossier courant n'est regardé que si le PATH le nomme (« . », ou un chemin relatif) ; une
// entrée vide du PATH (que execvp lit comme le dossier courant) est ignorée.
import { spawnSync } from 'node:child_process';
import { accessSync, statSync, constants as fsConstants } from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';

export const DOC_NET = 'https://while.sh/docs/net';

const PATHEXT_DEFAUT = '.COM;.EXE;.BAT;.CMD';

/**
 * Le chemin absolu de wh-net dans le PATH de env, ou null. Sous win32 : chaque extension de PATHEXT dans chaque dossier
 * du PATH (dans cet ordre), jamais le nom nu ni le dossier courant. Ailleurs : le premier fichier exécutable ; à
 * défaut, le premier fichier présent mais pas exécutable (son lancement dira EACCES, comme execvp).
 * platform, cwd et les accès au disque sont des paramètres pour que la recherche Windows se teste sur tout poste.
 */
export function trouverWhNet({
  env = process.env, platform = process.platform, cwd = process.cwd(), estFichier = fichier, estExecutable = executable,
} = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const cleChemin = platform === 'win32' ? Object.keys(env).find((k) => k.toUpperCase() === 'PATH') : 'PATH';
  const dossiers = String((cleChemin && env[cleChemin]) || '').split(p.delimiter)
    .map((d) => (platform === 'win32' ? d.replace(/^"(.*)"$/, '$1') : d))
    .filter((d) => d !== '');
  const cleExt = Object.keys(env).find((k) => k.toUpperCase() === 'PATHEXT');
  const exts = String((cleExt && env[cleExt]) || PATHEXT_DEFAUT).split(';').filter((e) => e.startsWith('.'));
  let pasExecutable = null;
  for (const d of dossiers) {
    const dossier = p.resolve(cwd, d);
    if (platform === 'win32') {
      for (const e of exts) {
        const chemin = p.join(dossier, `wh-net${e.toLowerCase()}`);
        if (estFichier(chemin)) return chemin;
      }
    } else {
      const chemin = p.join(dossier, 'wh-net');
      if (!estFichier(chemin)) continue;
      if (estExecutable(chemin)) return chemin;
      pasExecutable ??= chemin;
    }
  }
  return pasExecutable;
}

function fichier(chemin) {
  try { return statSync(chemin).isFile(); } catch { return false; }
}

function executable(chemin) {
  try { accessSync(chemin, fsConstants.X_OK); return true; } catch { return false; }
}

/** Lance wh-net avec ces arguments ; rend son code (128 + n s'il est tué par le signal n, comme le shell). */
export function net(args, io) {
  const explicite = process.env.WHILE_NET_BIN;
  const bin = explicite || trouverWhNet();
  if (!bin) {
    io.dire(`While Private Network n'est pas installé sur ce poste : wh-net est introuvable dans le PATH. `
      + `Installez wh-net (${DOC_NET}), ou donnez son chemin dans WHILE_NET_BIN.`);
    return 1;
  }
  const r = spawnSync(bin, args, { stdio: 'inherit' });
  if (r.error) {
    if (r.error.code === 'ENOENT') {
      io.dire(`While Private Network n'est pas installé sur ce poste : ${explicite ? `${bin} (WHILE_NET_BIN) est introuvable` : `wh-net est introuvable dans le PATH`}. `
        + `Installez wh-net (${DOC_NET}), ou donnez son chemin dans WHILE_NET_BIN.`);
    } else {
      io.dire(`${bin} (While Private Network) n'a pas pu être lancé : ${r.error.message}`);
    }
    return 1;
  }
  if (r.signal) return 128 + (constants.signals[r.signal] ?? 0);
  return r.status ?? 1;
}
