// ---------------------------------------------------------------------------
// Modello dati dell'app.
//
// Gerarchia:
//   Scheda  ->  Giorno[]  ->  Esercizio[]  ->  Schema (per settimana)
//
// Uno "Schema" descrive serie / ripetizioni / carico / recupero / nota, in
// numeri: la forma e le funzioni per leggerlo stanno in lib/schema.
// Un esercizio può usare UN solo schema uguale per tutte le settimane
// (variaPerSettimana = false, campo `schemaBase`) oppure UNO schema per
// settimana (variaPerSettimana = true, array `settimane` lungo numeroSettimane).
//
// ⚠️ Le schede salvate prima avevano schemi di testo ("15/12", "1,15min"):
// normalizzaScheda li converte quando la scheda si carica (lib/schema).
// ---------------------------------------------------------------------------

import { VISIBILITA_DEFAULT, visibilitaDi } from '../lib/visibilita.js'
import { normalizzaSchema, schemaVuoto } from '../lib/schema.js'
import { gruppiAggiornati } from '../lib/eserciziLibreria.js'
import { allineaCircuiti, circuitoDaEmom } from '../lib/circuiti.js'

export { schemaVuoto }

/** @returns {string} id univoco */
export function nuovoId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

// Giorni della settimana (lunedì-first, come il calendario). Gli indici 0..6
// sono la convenzione usata da `Scheda.giorniSettimana` (i giorni in cui ci si
// allena di solito), così sono confrontabili con `indiceSettimana(data)`.
export const GIORNI_SETTIMANA = [
  { id: 0, breve: 'Lun', label: 'Lunedì' },
  { id: 1, breve: 'Mar', label: 'Martedì' },
  { id: 2, breve: 'Mer', label: 'Mercoledì' },
  { id: 3, breve: 'Gio', label: 'Giovedì' },
  { id: 4, breve: 'Ven', label: 'Venerdì' },
  { id: 5, breve: 'Sab', label: 'Sabato' },
  { id: 6, breve: 'Dom', label: 'Domenica' },
]

/**
 * I posti della settimana di una scheda, uno per allenamento: i giorni di
 * allenamento in ordine, e quelli in `Scheda.doppi` due volte (due allenamenti
 * lo stesso giorno). Es. giorni [0,2,4] con doppi [0] → [0,0,2,4].
 * @param {{giorniSettimana?: number[], doppi?: number[]}} scheda
 * @returns {number[]}
 */
export function slotSettimana(scheda) {
  const doppi = new Set(scheda?.doppi || [])
  return (scheda?.giorniSettimana || []).flatMap((g) => (doppi.has(g) ? [g, g] : [g]))
}

/**
 * Indice 0..6 (lunedì-first) di una data, coerente con `GIORNI_SETTIMANA` e con
 * `Scheda.giorniSettimana`. Es. lunedì → 0, domenica → 6.
 * @param {Date} [data]
 * @returns {number}
 */
export function indiceSettimana(data = new Date()) {
  return (data.getDay() + 6) % 7
}

/**
 * @typedef {Object} Schema   vedi lib/schema
 * @property {{serie:number|null, rip:any, carico:any, perLato?:boolean}[]} fasi
 * @property {number|null} recuperoSec
 * @property {string} nota
 */

/**
 * @typedef {Object} Commento
 * @property {string} id
 * @property {string} testo
 * @property {string} autore     nome dell'utente che l'ha scritto
 * @property {string} creatoIl   ISO string
 */

/**
 * @typedef {Object} MediaRef
 * @property {string} id         id del file (vedi lib/media)
 * @property {'foto'|'video'} tipo
 * @property {string} nome       nome originale del file
 * @property {string} autore     nome dell'utente che l'ha aggiunto — da MOSTRARE
 * @property {string} autoreId   il suo id — è quello che CONTA: dice in quale
 *                               cartella sta il file e chi ne è il proprietario.
 *                               ⚠️ I nomi possono ripetersi (lo dice la stessa
 *                               schermata di registrazione): decidere "è mio"
 *                               guardando il nome vuol dire che due persone che
 *                               si chiamano uguale si vedono le cose private.
 * @property {'privata'|'pubblica'} visibilita  'privata' = solo l'autore la vede;
 *                                'pubblica' = la vede chi può vedere la scheda
 * @property {string} creatoIl   ISO string
 */

/**
 * @typedef {Object} Esercizio
 * @property {string} id
 * @property {string} nome
 * @property {string} nota                 nota generale dell'esercizio
 * @property {string} gruppo               id del gruppo PRINCIPALE (vedi lib/muscoli), '' = nessuno
 * @property {string[]} gruppi             tutti i gruppi, dal principale (i dip: petto e tricipiti)
 * @property {boolean} variaPerSettimana
 * @property {Schema} schemaBase           usato se variaPerSettimana = false
 * @property {Schema[]} settimane          usato se variaPerSettimana = true
 * @property {Commento[]} commenti         commenti/note libere (con autore)
 * @property {MediaRef[]} media            foto/video allegati (blob in IndexedDB)
 * @property {string[]} [sottogruppi]  i SOTTOGRUPPI scelti (lib/muscoli: femorali,
 *                               deltoidi, dorsali...). Assente = quelli della
 *                               libreria per il nome; [] = il gruppo intero.
 * @property {'forza'|'cardio'} [tipo]  scelto nell'editor;
 *                               assente = dal nome (lib/eserciziLibreria, tipoEsercizio)
 * @property {boolean} insiemeAlPrecedente  in SUPERSERIE con l'esercizio prima
 *                               (jumpset: si fanno di fila, recupero a fine giro).
 *                               Sul primo del giorno non conta. Vedi lib/superserie.
 */

export function nuovoEsercizio(overrides = {}) {
  return {
    id: nuovoId(),
    nome: '',
    nota: '',
    // Il gruppo PRINCIPALE, e l'elenco completo (i dip sono petto e tricipiti).
    // ⚠️ Si scrivono insieme con patchGruppi (lib/eserciziLibreria), che tiene
    // `gruppo` uguale al primo di `gruppi`.
    gruppo: '',
    gruppi: [],
    variaPerSettimana: false,
    schemaBase: schemaVuoto(),
    settimane: [],
    commenti: [],
    media: [],
    insiemeAlPrecedente: false,
    ...overrides,
  }
}

/**
 * @typedef {Object} Giorno
 * @property {string} id
 * @property {'workout'|'rest'} tipo
 * @property {string} nome        es. "Giorno A", "Rest"
 * @property {string} nota        es. "bici" per un rest attivo
 * @property {Esercizio[]} esercizi
 * @property {string} riscaldamento  riscaldamento e mobilità prima degli esercizi,
 *                                una voce per riga; '' = non c'è (lib/preparazione)
 * @property {string} stretching  lo stretching finale, come sopra
 * @property {boolean} [salvato]  ⚠️ solo sui giorni della scheda-contenitore
 *   `libera:true` (gli allenamenti liberi: quelli costruiti a mano col "+" e
 *   quelli generati dal consiglio). true = l'utente ha scelto di tenerlo, e
 *   compare in "Schede e allenamenti" come cosa da poter rifare; assente/false
 *   = resta una cosa fatta oggi. Non è "cancellato": il completamento c'è
 *   comunque, in calendario e nello storico.
 * @property {string} [copiaDi]  id di un altro giorno della scheda: questo ne è la
 *   ripetizione nella settimana (2 allenamenti diversi su 4 giorni: A B A B).
 *   È un giorno vero, con id e completamenti suoi, così progressi e calendario
 *   lo contano come gli altri; nome ed esercizi invece sono SEMPRE quelli
 *   dell'originale (allineaCopie), e si scrive solo lì (sorgenteDi).
 */
export function nuovoGiorno(overrides = {}) {
  return {
    id: nuovoId(),
    tipo: 'workout',
    nome: '',
    nota: '',
    esercizi: [],
    riscaldamento: '',
    stretching: '',
    ...overrides,
  }
}

/** Il giorno su cui va scritta una modifica a `giornoId`: l'originale, se è una copia. */
export function sorgenteDi(scheda, giornoId) {
  const g = scheda.giorni.find((x) => x.id === giornoId)
  return g?.copiaDi && scheda.giorni.some((x) => x.id === g.copiaDi) ? g.copiaDi : giornoId
}

/**
 * Le copie (`copiaDi`) riprendono nome, esercizi e preparazione dal loro
 * originale. Una copia il cui originale non c'è più resta un giorno a sé.
 */
export function allineaCopie(giorni) {
  const per = new Map(giorni.map((g) => [g.id, g]))
  return giorni.map((g) => {
    const o = g.copiaDi && per.get(g.copiaDi)
    if (!o || o.copiaDi) return g
    const { nome, esercizi, riscaldamento, stretching, nota } = o
    return { ...g, tipo: 'workout', nome, esercizi, riscaldamento, stretching, nota }
  })
}

/**
 * I giorni della scheda per `n` giorni a settimana e `k` allenamenti diversi
 * (l'editor a passi). Restano gli allenamenti già scritti (i primi `k`, in
 * ordine) e le copie già fatte, che hanno completamenti loro. Con meno
 * allenamenti che giorni le copie coprono i giorni in più (A B A B); con più
 * allenamenti che giorni non servono, il calendario li fa girare (A B, C D).
 * I riposi contano solo senza giorni scelti (pianoScheda): solo lì restano.
 * @returns {{ giorni: Giorno[], persi: Giorno[] }} `persi`: gli allenamenti tolti
 */
export function ricomponiGiorni(giorni, n, k) {
  const allenamenti = giorni.filter((g) => g.tipo === 'workout' && !g.copiaDi)
  const tenuti = []
  for (let i = 0; i < k; i++) {
    tenuti.push(allenamenti[i] || nuovoGiorno({ nome: `Giorno ${String.fromCharCode(65 + i)}` }))
  }
  const vecchieCopie = giorni.filter((g) => g.copiaDi)
  const copie = Array.from({ length: Math.max(0, n - k) }, (_, j) => ({
    ...(vecchieCopie[j] || nuovoGiorno()),
    copiaDi: tenuti[(k + j) % k].id,
  }))
  const restano = giorni.filter((g) => tenuti.includes(g) || (n === 0 && g.tipo === 'rest'))
  return {
    giorni: allineaCopie([...restano, ...tenuti.filter((g) => !restano.includes(g)), ...copie]),
    persi: allenamenti.slice(k),
  }
}

/**
 * L'allenamento `i` (fra quelli non copia, come nell'editor) scambiato col
 * vicino (`verso` -1/+1). Le copie seguono l'ordine nuovo come in
 * ricomponiGiorni (la p-esima fa `allenamenti[p % k]`), tenendo il più
 * possibile la loro: id e completamenti restano attaccati allo stesso allenamento.
 */
export function spostaAllenamento(giorni, i, verso) {
  const allenamenti = giorni.filter((g) => g.tipo === 'workout' && !g.copiaDi)
  const j = i + verso
  if (j < 0 || j >= allenamenti.length) return giorni
  const ordine = [...allenamenti]
  ;[ordine[i], ordine[j]] = [ordine[j], ordine[i]]
  const vecchie = giorni.filter((g) => g.copiaDi)
  const libere = [...vecchie]
  const vuole = vecchie.map((_, p) => ordine[p % ordine.length].id)
  // Prima ogni posto prende una copia che fa già quell'allenamento, poi le avanzate.
  const prese = vuole.map((id) => {
    const q = libere.findIndex((c) => c.copiaDi === id)
    return q < 0 ? null : libere.splice(q, 1)[0]
  })
  const copie = prese.map((c, p) => c || { ...libere.shift(), copiaDi: vuole[p] })
  let a = 0
  let c = 0
  return allineaCopie(
    giorni.map((g) => (g.copiaDi ? copie[c++] : allenamenti.includes(g) ? ordine[a++] : g)),
  )
}

/** La scheda con il giorno `giornoId` (o il suo originale) cambiato da `fn(giorno) → campi`. */
export function conGiorno(scheda, giornoId, fn) {
  const id = sorgenteDi(scheda, giornoId)
  return { ...scheda, giorni: allineaCopie(scheda.giorni.map((g) => (g.id === id ? { ...g, ...fn(g) } : g))) }
}

/**
 * @typedef {Object} Completamento
 * @property {string} [id]        la chiave dell'allenamento (106ª): nasce con lui
 *                                (nuovoId) e non cambia più; manca solo nelle copie
 *                                locali di prima (lib/fotoAllenamento, chiaveAllenamento)
 * @property {string} [chiaveVecchia]  '<schedaId>|<data ISO>' degli allenamenti nati
 *                                prima della 106ª: i link condivisi allora la portano
 * @property {number} settimana
 * @property {string} giornoId
 * @property {string} data        ISO string
 * @property {'pubblica'|'solo-pt'|'nascosta'} [visibilita]  chi vede questo
 *   allenamento fuori dal tuo profilo (vedi lib/visibilita); assente = pubblica
 */

/**
 * @typedef {Object} Scheda
 * @property {string} id
 * @property {string} nome
 * @property {string} nota
 * @property {number} numeroSettimane
 * @property {number} settimanaCorrente
 * @property {number[]} giorniSettimana   giorni della settimana (0..6, lunedì-first)
 *                                         in cui ci si allena di solito; usati per
 *                                         consigliare l'allenamento in base al giorno
 * @property {number[]} [doppi]           quelli fra `giorniSettimana` con DUE
 *                                         allenamenti (slotSettimana). Assente =
 *                                         nessuno: le app di prima lo ignorano e
 *                                         vedono un allenamento al giorno.
 * @property {string} [partenza]        'AAAA-MM-GG': il giorno da cui il programma
 *                                         segue il calendario (lib/pianoScheda,
 *                                         partenzaDi); vale solo con allenamenti fatti.
 * @property {Giorno[]} giorni
 * @property {Completamento[]} completamenti
 * @property {boolean} libera         true = scheda "contenitore" degli allenamenti
 *                                     consigliati/liberi (nascosta dagli elenchi;
 *                                     i suoi completamenti restano in calendario/storico)
 * @property {'pubblica'|'solo-pt'|'nascosta'} visibilita  chi vede questa scheda
 *                                     fuori dal tuo profilo (vedi lib/visibilita)
 * @property {string} creataIl
 */

/**
 * Una scheda fra quelle che si seguono: non il contenitore degli allenamenti
 * liberi, non una archiviata. Le archiviate restano per calendario, storico e
 * progressi (i loro allenamenti ci sono ancora), ma non si propongono più.
 */
export const schedaAttiva = (s) => !s.libera && !s.archiviata

/**
 * Terminata (`terminataIl`, dalla 144ª): finita quando lo si è deciso, anche a
 * metà. Esce dalle schede come un'archiviata, coi suoi allenamenti.
 */
export const termina = (scheda) => ({ ...scheda, archiviata: true, terminataIl: new Date().toISOString() })

/** Riattivata per portarla a termine: si riprende da dove si era. */
export const riprendi = (scheda) => ({ ...scheda, archiviata: false, terminataIl: undefined })

/**
 * Ripartire da capo: una scheda NUOVA con gli stessi giorni ed esercizi, dalla
 * settimana 1 e senza allenamenti. Quella di prima resta com'è, coi suoi
 * (calendario, storico, export). Ids nuovi, come per una scheda ricevuta:
 * due schede con gli stessi ids si pesterebbero i piedi.
 */
export function daCapo(scheda) {
  const ids = new Map((scheda.giorni || []).map((g) => [g.id, nuovoId()]))
  const {
    completamenti: _c,
    archiviata: _ar,
    archiviataIl: _ai,
    terminataIl: _t,
    programma: _p,
    pause: _pa,
    saltati: _s,
    iniziaIl: _i,
    partenza: _pz,
    ...resto
  } = scheda
  return {
    ...resto,
    id: nuovoId(),
    giorni: (scheda.giorni || []).map((g) => ({
      ...g,
      id: ids.get(g.id),
      ...(g.copiaDi && { copiaDi: ids.get(g.copiaDi) }),
      esercizi: (g.esercizi || []).map((e) => ({ ...e, id: nuovoId() })),
    })),
    completamenti: [],
    settimanaCorrente: 1,
    creataIl: new Date().toISOString(),
  }
}

export function nuovaScheda(overrides = {}) {
  return {
    id: nuovoId(),
    nome: 'Nuova scheda',
    nota: '',
    numeroSettimane: 5,
    settimanaCorrente: 1,
    giorniSettimana: [],
    giorni: [],
    completamenti: [],
    libera: false,
    // Come nasce: visibile agli altri, salvo che l'utente dica il contrario.
    visibilita: VISIBILITA_DEFAULT,
    creataIl: new Date().toISOString(),
    ...overrides,
  }
}

/**
 * Restituisce lo schema effettivo di un esercizio per una data settimana (1-based).
 * @param {Esercizio} esercizio
 * @param {number} settimana
 * @returns {Schema}
 */
export function schemaPerSettimana(esercizio, settimana) {
  if (!esercizio.variaPerSettimana) return normalizzaSchema(esercizio.schemaBase)
  const idx = Math.min(Math.max(settimana, 1), esercizio.settimane.length) - 1
  return normalizzaSchema(esercizio.settimane[idx] || esercizio.schemaBase)
}

/**
 * Normalizza una scheda caricata (retro-compatibilità / campi mancanti) e
 * garantisce che gli array `settimane` abbiano la lunghezza corretta.
 * @param {Scheda} scheda
 * @returns {Scheda}
 */
export function normalizzaScheda(scheda) {
  const numeroSettimane = scheda.numeroSettimane || 5
  const giorni = (scheda.giorni || []).map((g) => ({
    ...nuovoGiorno(),
    ...g,
    // I circuiti (lib/circuiti) con le serie in conto: una scheda vecchia o
    // importata le ha giuste da subito. Il campo `emom` di prima diventa `circuito`.
    esercizi: allineaCircuiti((g.esercizi || []).map((e) => {
      const es = { ...nuovoEsercizio(), ...circuitoDaEmom(e) }
      // Un calf raise scritto "gambe" prima che i polpacci fossero un gruppo.
      Object.assign(es, gruppiAggiornati(es))
      es.schemaBase = normalizzaSchema(es.schemaBase)
      es.settimane = (es.settimane || []).map(normalizzaSchema)
      if (es.variaPerSettimana) {
        const arr = Array.from({ length: numeroSettimane }, (_, i) =>
          es.settimane[i] || es.settimane[es.settimane.length - 1] || schemaVuoto(),
        )
        es.settimane = arr
      }
      // Retro-compatibilità: gli esercizi salvati prima dei commenti/media.
      es.commenti = Array.isArray(es.commenti) ? es.commenti : []
      // I media salvati prima della visibilità restano pubblici (comportamento
      // storico: erano visibili a chiunque guardasse la scheda).
      es.media = Array.isArray(es.media)
        ? es.media.map((m) => ({ visibilita: 'pubblica', ...m }))
        : []
      return es
    })),
  }))
  return {
    ...nuovaScheda(),
    ...scheda,
    numeroSettimane,
    // Senza fine il contatore delle settimane non ha un tetto.
    settimanaCorrente: scheda.senzaFine
      ? scheda.settimanaCorrente || 1
      : Math.min(scheda.settimanaCorrente || 1, numeroSettimane),
    // Retro-compatibilità: le schede salvate prima dei giorni di allenamento.
    giorniSettimana: Array.isArray(scheda.giorniSettimana)
      ? scheda.giorniSettimana.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : [],
    // I doppi valgono solo sui giorni di allenamento (vedi slotSettimana).
    doppi: Array.isArray(scheda.doppi)
      ? [...new Set(scheda.doppi)].filter((n) => scheda.giorniSettimana?.includes(n)).sort((a, b) => a - b)
      : [],
    giorni: allineaCopie(giorni),
    // Lo schema congelato di ogni allenamento fatto: anche lui nella forma nuova.
    completamenti: (scheda.completamenti || []).map((c) =>
      Array.isArray(c.esercizi)
        ? {
            ...c,
            esercizi: c.esercizi.map(circuitoDaEmom).map((e) => ({
              ...e,
              ...gruppiAggiornati(e),
              schema: normalizzaSchema(e.schema),
            })),
          }
        : c,
    ),
    // Le schede salvate prima della visibilità erano visibili a chiunque: il
    // default di visibilitaDi() le lascia pubbliche.
    visibilita: visibilitaDi(scheda),
  }
}
