// ---------------------------------------------------------------------------
// IL PROGRAMMA DELLA SCHEDA SUL CALENDARIO: che cosa tocca fare ogni giorno
// (un allenamento o riposo), e che cosa è stato SALTATO.
//
// Due modi, a seconda di come è fatta la scheda:
//   - con i "Giorni di allenamento" (Scheda.giorniSettimana, i chip Lun..Dom)
//     gli allenamenti cadono in ordine su quei giorni, gli altri sono riposo;
//     un giorno in `Scheda.doppi` ne prende DUE di fila (`giorno` e `altri`);
//   - senza, vale l'elenco dei giorni della scheda così com'è, uno al giorno,
//     compresi i giorni "Rest" (se non ce ne sono, ogni giorno è allenamento).
//
// ⚠️ IL PROGRAMMA SEGUE IL CALENDARIO (183ª, chiesto dall'utente). Parte da un
// giorno fisso (`partenzaDi`, salvato in `Scheda.partenza`) e da lì ogni
// giorno ha il suo allenamento, fatto o no. Prima ripartiva dall'ultimo
// allenamento fatto col primo non fatto: saltato l'ultimo giorno di una
// settimana, la settimana non si chiudeva mai e la Home riproponeva lo stesso
// allenamento per sempre, anche dopo aver cominciato la settimana dopo.
// Adesso oggi tocca quello di oggi, e quelli passati e non fatti finiscono fra
// i SALTATI (`saltati`, lib/saltati): si recuperano da lì, a parte.
//
// Un allenamento fatto vale per il posto in programma (`slot`) dello stesso
// giorno della scheda nello stesso GIRO (una passata di tutti gli allenamenti:
// con tanti chip quanti allenamenti, la settimana lun-dom): prima del giorno
// in programma è ANTICIPATO, dopo è in RITARDO. Finito un giro prima del
// tempo, si può già cominciare il successivo. Un RECUPERO (`recupera` = la
// chiave del posto saltato) vale per quel posto e basta.
// La settimana della scheda è quella del giro di oggi; `allineaAlCalendario`
// la scrive nella scheda, perché il resto dell'app (statoScheda) la legge da lì.
// ⚠️ Mai cominciata il programma parte OGGI: non si salta una cosa mai
// cominciata (e una scheda creata la sera non segna "saltato"). Con
// `Scheda.iniziaIl` ('AAAA-MM-GG', lo sceglie il PT mandandola) parte quel
// giorno, se è ancora da venire. Quello che si fa prima da questa scheda non
// conta (primaDellInizio): resta nello storico, ma la scheda parte intera.
// Un giorno si può CAMBIARE a mano (Scheda.programma, più sotto): un altro
// allenamento della scheda, riposo, o uno fuori dalla scheda. L'allenamento
// che c'era scivola al prossimo giorno di allenamento, e uno della scheda
// messo a mano non si ripete quando toccherebbe.
// ⚠️ Il programma finisce con la scheda: oltre gli allenamenti che restano
// (settimane comprese) il calendario non mostra più niente.
// Una PAUSA (Scheda.pause, più sotto: vacanza, malattia) ferma il programma:
// i suoi giorni non sono saltati e non consumano allenamenti, al ritorno si
// riprende da dove si era.
// La STORIA (`storicoProgramma`, in fondo) non si salva: si ricostruisce dal
// programma e dagli allenamenti fatti. ⚠️ Cambiando chip o programma cambia anche lei.
// ---------------------------------------------------------------------------

import { avanzaSeFinita, conSostituiti, giorniWorkout, impostaSettimana, primaDellInizio, statoScheda } from './progression'
import { indiceSettimana, schedaAttiva, slotSettimana } from '../data/model'

// Il numero del giorno, senza ore: il conto dei giorni non sente l'ora legale.
export function numeroGiorno(data) {
  const d = new Date(data)
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000)
}

function dataDaNumero(n) {
  const d = new Date(n * 86400000)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

const lunediDi = (n) => n - indiceSettimana(dataDaNumero(n))
const numeroIso = (iso) => numeroGiorno(`${iso}T12:00`)

// Gli allenamenti fatti con questa scheda che contano, in ordine di data.
function fattiDi(scheda) {
  return (scheda.completamenti || [])
    .filter((c) => c.data && !primaDellInizio(scheda, c))
    .sort((a, b) => new Date(a.data) - new Date(b.data))
}

// L'ultima volta che ci si è allenati con questa scheda (il completamento più recente).
function ultimoFatto(scheda) {
  return fattiDi(conSostituiti(scheda)).at(-1) || null
}

// Quanti giorni dura un giro: con i chip le settimane che servono a fare
// tutti gli allenamenti, senza la lunghezza dell'elenco (riposi compresi).
function giorniDelGiro(scheda) {
  const chip = slotSettimana(scheda).length
  if (chip) return 7 * Math.max(1, Math.round(giorniWorkout(scheda).length / chip))
  return Math.max(1, (scheda.giorni || []).length)
}

/**
 * Il giorno (numeroGiorno) da cui parte il programma.
 *   - mai cominciata: oggi, o `iniziaIl` se è ancora da venire;
 *   - `Scheda.partenza`, se c'è (la scrive `allineaAlCalendario`);
 *   - se no (le schede di prima): alla settimana 1 il giorno del primo
 *     allenamento; più avanti si conta all'indietro dal primo allenamento
 *     della settimana in corso, così la settimana di oggi resta quella che
 *     la scheda diceva. Una settimana non ancora cominciata comincia dopo
 *     l'ultimo allenamento, e non prima di questa settimana.
 * ponytail: il conto all'indietro non sa delle pause.
 */
export function partenzaDi(scheda, oggi = new Date()) {
  const nOggi = numeroGiorno(oggi)
  const fatti = fattiDi(conSostituiti(scheda)).filter((c) => !c.recupera)
  // ⚠️ Senza allenamenti una `partenza` non vale: è di una copia (mandata, ricominciata).
  if (!fatti.length) return Math.max(nOggi, scheda.iniziaIl ? numeroIso(scheda.iniziaIl) : 0)
  if (scheda.partenza) return numeroIso(scheda.partenza)
  const w = Math.max(1, scheda.settimanaCorrente || 1)
  if (w === 1) return numeroGiorno(fatti[0].data)
  const chip = slotSettimana(scheda).length > 0
  const primo = fatti.find((c) => (c.settimana || 1) === w)
  let inizio
  if (primo) {
    const n = numeroGiorno(primo.data)
    inizio = chip ? lunediDi(n) : n - Math.max(0, (scheda.giorni || []).findIndex((g) => g.id === primo.giornoId))
  } else {
    const ultimo = numeroGiorno(fatti.at(-1).data)
    inizio = chip ? Math.max(lunediDi(ultimo) + 7, lunediDi(nOggi)) : Math.max(ultimo + 1, nOggi)
  }
  return inizio - (w - 1) * giorniDelGiro(scheda)
}

/**
 * La scheda alla settimana `settimana` da oggi ("riparti dalla 3"): il
 * programma riparte di qui, con questa settimana in corso.
 */
export function conSettimana(scheda, settimana, oggi = new Date()) {
  const s = impostaSettimana(scheda, settimana)
  const nOggi = numeroGiorno(oggi)
  const inizio = slotSettimana(s).length ? lunediDi(nOggi) : nOggi
  return { ...s, partenza: chiaveData(dataDaNumero(inizio - (s.settimanaCorrente - 1) * giorniDelGiro(s))) }
}

/**
 * Il calendario della scheda: giorno per giorno da `partenza`, coi posti in
 * programma (`slot`) e gli allenamenti fatti messi ognuno al suo posto.
 * Interno: lo leggono pianoScheda, storicoProgramma e allineaAlCalendario.
 */
function calendario(schedaVera, oggi) {
  const scheda = conSostituiti(schedaVera)
  const workout = giorniWorkout(scheda)
  if (!workout.length) return null
  const nOggi = numeroGiorno(oggi)
  const P = partenzaDi(schedaVera, oggi)
  const fatti = fattiDi(scheda)
  const totale = scheda.senzaFine ? Infinity : workout.length * Math.max(1, scheda.numeroSettimane || 1)

  // Giorno della settimana → quanti allenamenti (2 nei doppi).
  const chip = new Map()
  for (const n of slotSettimana(scheda)) if (n >= 0 && n <= 6) chip.set(n, (chip.get(n) || 0) + 1)
  const sequenza = scheda.giorni || []

  const giornate = new Map() // n → { tipo, slot: [], giorno?, nome?, modificato? }
  const slots = []
  const perChiave = new Map()
  const inizioGiro = [P] // giro → primo giorno
  let fino = P - 1
  let preso = 0 // allenamenti presi dalla scheda
  let passo = 0 // posti dell'elenco consumati (modo senza chip)
  let ultimoPosto = -Infinity // l'ultimo giorno con un allenamento della scheda in programma
  // Allenamenti della scheda già messi a mano su un giorno: la prossima volta
  // che toccherebbero si passa oltre (non si fanno due volte).
  const giaMessi = []

  const posto = (n, giorno, k) => {
    const giro = Math.floor(Math.min(k, totale - 1) / workout.length)
    for (let x = inizioGiro.length; x <= giro; x++) inizioGiro[x] = n
    const s = { n, giorno, giro, chiave: `${chiaveData(dataDaNumero(n))}:${giorno.id}`, fatto: null }
    slots.push(s)
    if (!perChiave.has(s.chiave)) perChiave.set(s.chiave, s)
    return s
  }
  const prossimo = (n) => {
    while (preso < totale) {
      const k = preso++
      const g = workout[k % workout.length]
      const i = giaMessi.indexOf(g.id)
      if (i < 0) {
        ultimoPosto = n
        return posto(n, g, k)
      }
      giaMessi.splice(i, 1)
    }
    return null
  }

  function avanza(limite) {
    while (fino < limite) {
      fino++
      const chiave = chiaveData(dataDaNumero(fino))
      if (inPausa(scheda, chiave)) {
        // Fermo: niente saltati, niente allenamenti consumati.
        giornate.set(fino, { tipo: 'pausa', giorno: null, slot: [] })
        continue
      }
      const voce = modificaDi(scheda, chiave)
      if (voce) {
        // Un giorno cambiato a mano. Quello che c'era non va perso: un
        // allenamento scivola al prossimo giorno buono; un riposo invece è
        // stato preso, e se ne va.
        if (!chip.size && sequenza[passo % sequenza.length]?.tipo === 'rest') passo++
        const g = giornataDaModifica(voce, workout)
        const slot = []
        if (g.tipo === 'workout') {
          giaMessi.push(g.giorno.id)
          slot.push(posto(fino, g.giorno, preso))
        }
        giornate.set(fino, { ...g, slot })
        continue
      }
      let quanti = 0
      let riposo = null
      if (chip.size) quanti = chip.get(indiceSettimana(dataDaNumero(fino))) || 0
      else {
        const v = sequenza[passo++ % sequenza.length]
        if (v.tipo === 'rest') riposo = v
        else quanti = 1
      }
      const slot = []
      for (let k = 0; k < quanti; k++) {
        const s = prossimo(fino)
        if (s) slot.push(s)
      }
      // Dopo l'ultimo allenamento che resta la scheda è finita: niente più giorni.
      if (preso >= totale && !slot.length && fino > ultimoPosto) giornate.set(fino, null)
      else if (slot.length) giornate.set(fino, { tipo: 'workout', slot })
      else giornate.set(fino, { tipo: 'rest', giorno: riposo?.id ? riposo : null, slot: [] })
    }
  }

  // Abbastanza avanti da avere il giro dopo quello dell'ultimo allenamento.
  const ultimo = fatti.length ? numeroGiorno(fatti.at(-1).data) : nOggi
  avanza(Math.max(nOggi, ultimo) + 2 * giorniDelGiro(scheda) + 7)

  // Il giro in cui cade il giorno `n`.
  const giroDi = (n) => {
    let g = 0
    while (g + 1 < inizioGiro.length && inizioGiro[g + 1] <= n) g++
    return g
  }
  // Ogni allenamento fatto al suo posto (vedi in cima).
  for (const f of fatti) {
    const n = numeroGiorno(f.data)
    if (n < P) continue
    if (f.recupera) {
      const s = perChiave.get(f.recupera)
      if (s && !s.fatto) s.fatto = f
      continue
    }
    const g = giroDi(n)
    const libero = (giro) => slots.find((s) => s.giro === giro && s.giorno.id === f.giornoId && !s.fatto)
    let s = libero(g)
    if (!s && slots.every((x) => x.giro !== g || x.fatto)) s = libero(g + 1)
    if (s) s.fatto = f
  }

  const ultimoGiro = scheda.senzaFine ? Infinity : Math.max(1, scheda.numeroSettimane || 1) - 1
  return {
    scheda,
    P,
    nOggi,
    giornate,
    slots,
    avanza,
    giroDi,
    haFatti: fatti.some((c) => !c.recupera && numeroGiorno(c.data) >= P),
    settimana: Math.min(giroDi(nOggi), ultimoGiro) + 1,
    finita: preso >= totale && nOggi > ultimoPosto,
  }
}

const fattoIl = (s) => numeroGiorno(s.fatto.data)

// Fra le schede con un allenamento ancora da fare, quella usata per ultima (o,
// mai usata, inserita per ultima). ⚠️ Una salvata apposta non attiva (dal PT, da
// un amico) e mai usata resta fuori: se no, senza una scelta fatta, diventava
// lei l'attiva solo perché è la più nuova.
function usataPerUltima(schede) {
  let migliore = null
  let quando = -Infinity
  for (const scheda of schede || []) {
    if (!schedaAttiva(scheda)) continue
    if (!statoScheda(scheda).giornoCorrente) continue
    const ultimo = ultimoFatto(scheda)
    if (scheda.attiva === false && !ultimo) continue
    const t = new Date(ultimo?.data || scheda.creataIl || 0).getTime() || 0
    if (!migliore || t > quando) {
      migliore = scheda
      quando = t
    }
  }
  return migliore
}

/**
 * La scheda ATTIVA: quella scelta con "Rendi attiva" (`attiva: true`), che è
 * l'unica che la Home propone. Scelta e poi archiviata, non ce n'è nessuna
 * finché non se ne sceglie un'altra: proporre di nascosto un'altra scheda
 * sarebbe decidere al posto di chi si allena. Mai scelta (gli account di
 * prima), vale quella usata per ultima, così la Home non resta vuota.
 * ⚠️ Può essere una scheda finita: lo dice la Home (lib/oggi).
 */
export function schedaAttivaOra(schede) {
  const scelta = (schede || []).find((s) => s.attiva && !s.libera)
  if (scelta) return scelta.archiviata ? null : scelta
  return usataPerUltima(schede)
}

/** La scheda attiva, se ha ancora un allenamento da fare, col suo stato. */
export function schedaInCorso(schede) {
  const scheda = schedaAttivaOra(schede)
  if (!scheda) return null
  const stato = statoScheda(scheda)
  return stato.giornoCorrente ? { scheda, stato } : null
}

/**
 * Il programma di una scheda visto da `oggi`.
 * @returns {null | {
 *   previsto: (data: Date|string) => null | {
 *     tipo: 'workout'|'rest'|'esterno'|'pausa', giorno: object|null, nome?: string,
 *     altri?: object[], saltato: boolean, recuperabile?: boolean, modificato?: object,
 *     settimana?: number, chiave?: string, anticipato?: boolean, fattoIl?: number,
 *   },
 *   oggi: null | ReturnType<previsto>,
 *   prossimo: null | { data: Date, giorno: object, altri?: object[], settimana: number },
 *   daIniziare: Date|null,
 *   settimana: number,
 *   saltati: { chiave: string, n: number, data: Date, giorno: object, settimana: number }[],
 *   finita: boolean,
 * }}
 *   `previsto` di un giorno passato dice solo i saltati; `saltati` sono tutti
 *   quelli non fatti fino a ieri, dal più vecchio.
 */
export function pianoScheda(schedaVera, oggi = new Date()) {
  if (!schedaVera || schedaVera.libera) return null
  if (statoScheda(conSostituiti(schedaVera)).schedaCompletata) return null
  const cal = calendario(schedaVera, oggi)
  if (!cal) return null
  const { P, nOggi, giornate, avanza, giroDi } = cal
  const giroOggi = giroDi(nOggi)

  const previsto = (data) => {
    const n = numeroGiorno(data)
    if (n < P || n - nOggi > 400) return null
    avanza(n)
    const x = giornate.get(n)
    if (!x) return null
    const { slot, ...giornata } = x
    if (x.tipo === 'pausa') return n >= nOggi ? { ...giornata, saltato: false } : null
    const aperti = slot.filter((s) => !s.fatto)
    const extra = x.modificato ? { modificato: x.modificato } : {}
    if (n < nOggi) {
      if (!aperti.length) return null
      return {
        tipo: 'workout',
        giorno: aperti[0].giorno,
        altri: aperti.slice(1).map((s) => s.giorno),
        saltato: true,
        recuperabile: giroDi(n) === giroOggi,
        settimana: aperti[0].giro + 1,
        chiave: aperti[0].chiave,
        ...extra,
      }
    }
    if (x.tipo !== 'workout') return { ...giornata, saltato: false }
    if (!aperti.length) {
      // Già fatto: prima (anticipato, il giorno resta libero) o oggi stesso.
      const quando = Math.min(...slot.map(fattoIl))
      return { tipo: 'rest', giorno: null, saltato: false, anticipato: quando < n, fattoIl: quando, ...extra }
    }
    return {
      tipo: 'workout',
      giorno: aperti[0].giorno,
      altri: aperti.slice(1).map((s) => s.giorno),
      saltato: false,
      settimana: aperti[0].giro + 1,
      chiave: aperti[0].chiave,
      ...extra,
    }
  }

  const oggiPrevisto = previsto(dataDaNumero(nOggi))
  let prossimo = null
  for (let k = 1; k <= 14 && !prossimo; k++) {
    const g = previsto(dataDaNumero(nOggi + k))
    if (g?.tipo === 'workout') prossimo = { data: dataDaNumero(nOggi + k), giorno: g.giorno, altri: g.altri, settimana: g.settimana }
  }
  const saltati = cal.slots
    .filter((s) => s.n < nOggi && !s.fatto)
    .map((s) => ({ chiave: s.chiave, n: s.n, data: dataDaNumero(s.n), giorno: s.giorno, settimana: s.giro + 1 }))

  return {
    previsto,
    oggi: oggiPrevisto,
    prossimo,
    daIniziare: P > nOggi ? dataDaNumero(P) : null,
    settimana: cal.settimana,
    saltati,
    finita: cal.finita,
  }
}

/**
 * La scheda col calendario scritto dentro, da salvare: `partenza` (così non
 * cambia più) e la settimana in corso (`settimanaCorrente`, che il resto
 * dell'app legge da lì: passata la settimana si va avanti anche con un
 * allenamento saltato). Gli allenamenti del giro di oggi segnati in un'altra
 * settimana — le schede di prima, ferme in una settimana col buco — passano in
 * questa. Quelli più vecchi restano come sono.
 */
export function allineaAlCalendario(scheda, oggi = new Date()) {
  if (!scheda || scheda.libera || scheda.archiviata) return scheda
  const cal = calendario(scheda, oggi)
  if (!cal?.haFatti) return scheda
  const giroOggi = cal.giroDi(cal.nOggi)
  const sposta = new Map()
  for (const s of cal.slots) {
    if (s.fatto && !s.fatto.recupera && s.giro === giroOggi && s.fatto.settimana !== s.giro + 1) sposta.set(s.fatto, s.giro + 1)
  }
  const partenza = chiaveData(dataDaNumero(cal.P))
  const settimana = Math.max(scheda.settimanaCorrente || 1, cal.settimana)
  if (!sposta.size && partenza === scheda.partenza && settimana === scheda.settimanaCorrente) return scheda
  const rimetti = (lista) => lista?.map((c) => (sposta.has(c) ? { ...c, settimana: sposta.get(c) } : c))
  return avanzaSeFinita({
    ...scheda,
    partenza,
    settimanaCorrente: settimana,
    completamenti: rimetti(scheda.completamenti) || [],
    ...(scheda.sostituiti ? { sostituiti: rimetti(scheda.sostituiti) } : {}),
  })
}

/** Il nome di una giornata d'allenamento: "Petto", o "Petto + Gambe" in un doppio. */
export function nomeGiornata(x) {
  return [x.giorno, ...(x.altri || [])].map((g) => g.nome).join(' + ')
}

// -- le modifiche a mano ------------------------------------------------------
//
// Scheda.programma = { 'AAAA-MM-GG': Modifica }, una per giorno:
//   { tipo:'giorno', giornoId }        un altro allenamento di questa scheda
//   { tipo:'riposo' }
//   { tipo:'allenamento', schedaId, giornoId, nome }   uno fuori dalla scheda:
//                                      di un'altra scheda o salvato (`libera`)
//   { tipo:'altro', nome }             qualcosa fuori dall'app ("Calcetto")
// ⚠️ Sta dentro la scheda (`dati`): niente colonne nuove nel database.

/** La chiave del giorno, in orario locale: '2026-10-07'. */
export function chiaveData(data) {
  const d = new Date(data)
  const due = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}`
}

function modificaDi(scheda, chiave) {
  const voce = scheda.programma?.[chiave]
  if (!voce || typeof voce !== 'object') return null
  if (voce.tipo === 'giorno') {
    return scheda.giorni?.some((g) => g.id === voce.giornoId && g.tipo === 'workout') ? voce : null
  }
  if (voce.tipo === 'riposo') return voce
  if ((voce.tipo === 'allenamento' || voce.tipo === 'altro') && String(voce.nome || '').trim()) return voce
  return null
}

function giornataDaModifica(voce, workout) {
  if (voce.tipo === 'giorno') {
    return { tipo: 'workout', giorno: workout.find((g) => g.id === voce.giornoId), modificato: voce }
  }
  if (voce.tipo === 'riposo') return { tipo: 'rest', giorno: null, modificato: voce }
  return { tipo: 'esterno', giorno: null, nome: String(voce.nome).trim(), modificato: voce }
}

/**
 * La scheda con il giorno `data` cambiato (`voce` null = torna al programma).
 * Le modifiche di più di due mesi fa si buttano: non servono più.
 */
export function conModifica(scheda, data, voce) {
  const chiave = chiaveData(data)
  const limite = chiaveData(new Date(Date.now() - 60 * 86400000))
  const programma = {}
  for (const [k, v] of Object.entries(scheda.programma || {})) {
    if (k !== chiave && k >= limite) programma[k] = v
  }
  if (voce) programma[chiave] = voce
  return { ...scheda, programma }
}

/**
 * La riga della card "Allenamento di oggi" per una scheda in corso. I saltati
 * non c'entrano: hanno il loro elenco (lib/saltati).
 * @returns {string|null} null = oggi il programma non dice niente
 */
export function messaggioOggi(scheda, stato, piano) {
  const oggi = piano?.oggi
  if (piano?.daIniziare) {
    const quando = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(piano.daIniziare)
    return `${scheda.nome} inizia ${quando}`
  }
  if (oggi?.tipo === 'pausa') return 'Oggi sei in pausa'
  if (oggi?.tipo === 'rest') {
    if (piano.prossimo) {
      const quando = new Intl.DateTimeFormat('it-IT', { weekday: 'long' }).format(piano.prossimo.data)
      return `Oggi riposo · prossimo: ${nomeGiornata(piano.prossimo)} ${quando}`
    }
    return 'Oggi riposo'
  }
  if (oggi?.tipo === 'esterno') return `Oggi: ${oggi.nome}`
  const nome = oggi?.tipo === 'workout' ? nomeGiornata(oggi) : stato.giornoCorrente?.nome
  return nome ? `${nome} · Sett ${oggi?.settimana || stato.settimana} · ${scheda.nome}` : null
}

// -- le pause ------------------------------------------------------------------
//
// Scheda.pause = [{ dal:'AAAA-MM-GG', al:'AAAA-MM-GG' }], estremi compresi,
// anche nel futuro (una vacanza già decisa). ⚠️ Nei `dati`, come `programma`.

/** Il giorno `chiave` ('AAAA-MM-GG') cade in una pausa. */
export function inPausa(scheda, chiave) {
  return (scheda.pause || []).some((p) => p.dal <= chiave && chiave <= p.al)
}

/** La scheda con una pausa in più (date in qualunque ordine). */
export function conPausa(scheda, dal, al) {
  const [da, a] = [chiaveData(dal), chiaveData(al)].sort()
  return { ...scheda, pause: [...(scheda.pause || []), { dal: da, al: a }] }
}

/** La scheda senza la pausa numero `i`. */
export function senzaPausa(scheda, i) {
  return { ...scheda, pause: (scheda.pause || []).filter((_, k) => k !== i) }
}

// -- la storia -----------------------------------------------------------------

/**
 * Cosa mostra un giorno nel calendario, nella forma che vuole `classeGiorno`
 * (lib/oggi): da oggi in poi il programma, prima la storia. Lo usano il
 * calendario e la settimana della Home, così dicono la stessa cosa.
 */
export function giornataDelCalendario(data, piano, storico, oggi = new Date()) {
  const n = numeroGiorno(data)
  const nOggi = numeroGiorno(oggi)
  const x = piano?.previsto(data) || null
  if (x) return x
  const m = n < nOggi ? storico?.get(n) : null
  if (!m) return null
  if (m.stato === 'pausa') return { tipo: 'pausa', giorno: null, saltato: false }
  return {
    ...m.giornata,
    saltato: m.stato === 'saltato',
    recuperabile: m.stato === 'recuperabile',
    ritardo: m.stato === 'ritardo',
  }
}

/**
 * Che cosa è successo ai giorni passati della scheda, fino a ieri:
 *   - 'saltato': c'era un allenamento e non lo si è fatto (o lo si è
 *     recuperato in un giro dopo);
 *   - 'recuperabile': non ancora fatto, ma è del giro di oggi;
 *   - 'ritardo': fatto più tardi, nello stesso giro;
 *   - 'anticipato': era in programma, ma lo si è fatto prima (è libero);
 *   - 'pausa': il giorno sta in una pausa.
 * `fattoIl` (ritardo, anticipato): il `numeroGiorno` in cui lo si è fatto davvero.
 * @returns {Map<number, {stato:'saltato'|'recuperabile'|'ritardo'|'anticipato'|'pausa', giornata:object|null, fattoIl?:number|null}>}
 *   per `numeroGiorno`
 */
export function storicoProgramma(schedaVera, oggi = new Date()) {
  const out = new Map()
  const cal = schedaVera && !schedaVera.libera ? calendario(schedaVera, oggi) : null
  if (cal) {
    const { P, nOggi, giornate, giroDi } = cal
    const giroOggi = giroDi(nOggi)
    for (let n = P; n < nOggi; n++) {
      const x = giornate.get(n)
      if (!x?.slot.length) continue
      const giornata = { tipo: 'workout', giorno: x.slot[0].giorno, altri: x.slot.slice(1).map((s) => s.giorno) }
      if (x.modificato) giornata.modificato = x.modificato
      if (x.slot.some((s) => !s.fatto)) {
        out.set(n, { stato: giroDi(n) === giroOggi ? 'recuperabile' : 'saltato', giornata, fattoIl: null })
        continue
      }
      const quando = x.slot.map(fattoIl)
      if (quando.every((q) => q < n)) out.set(n, { stato: 'anticipato', giornata, fattoIl: Math.min(...quando) })
      else if (quando.some((q) => q > n)) {
        const inTempo = x.slot.every((s) => fattoIl(s) <= n || giroDi(fattoIl(s)) === s.giro)
        out.set(n, { stato: inTempo ? 'ritardo' : 'saltato', giornata, fattoIl: inTempo ? Math.max(...quando) : null })
      }
    }
  }
  // Le pause passate, anche fuori dal programma (prima di cominciare, per dire).
  const nOggi = numeroGiorno(oggi)
  for (const p of schedaVera?.libera ? [] : schedaVera?.pause || []) {
    const fine = Math.min(numeroGiorno(p.al), nOggi - 1)
    for (let n = Math.max(numeroGiorno(p.dal), fine - 400); n <= fine; n++) {
      out.set(n, { stato: 'pausa', giornata: null })
    }
  }
  return out
}
