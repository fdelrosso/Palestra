// ---------------------------------------------------------------------------
// "Allenamento di oggi": cosa c'è da fare adesso, deciso in un posto solo.
//
// ⚠️ Lo usano in DUE: il riquadro grande della home (pages/InizioPage) e il
// tocco sul giorno di oggi nel calendario (pages/CalendarPage). È la stessa
// domanda, e quando erano due funzioni separate sull'ultimo caso rispondevano
// diverso — il genere di differenza che nessuno nota scrivendola e tutti
// notano usandola.
//
// Quattro situazioni, in quest'ordine:
//   1. una sessione aperta → si riprende quella;
//   2. oggi hai già finito → il recap. ⚠️ Sta PRIMA della scheda, e ci deve
//      stare: con un programma attivo, se venisse dopo, si finirebbe sempre
//      sulla scheda e l'allenamento appena fatto non sarebbe raggiungibile, né
//      da guardare né da cancellare. Proporre il prossimo a chi esce dalla
//      doccia è un riquadro che mente;
//   3. c'è una scheda in corso → il suo giorno corrente, col nome vero;
//   4. non c'è nessuna scheda → l'allenamento su misura, coi gruppi che tocca
//      allenare secondo lo storico.
// ---------------------------------------------------------------------------

import {
  giornataDelCalendario,
  messaggioOggi,
  nomeGiornata,
  pianoScheda,
  schedaAttivaOra,
  schedaInCorso,
} from './pianoScheda'
import { analizzaStorico, gruppiConsigliati } from './consiglio'
import { gruppiEsercizio } from './eserciziLibreria'
import { gruppoDi } from './muscoli'
import { serieFatte } from './recap'

// Chiave "anno-mese-giorno" in orario locale (per raggruppare i completamenti).
export function chiaveGiorno(anno, mese, giorno) {
  return `${anno}-${mese}-${giorno}`
}
export function chiaveDaData(iso) {
  const d = new Date(iso)
  return chiaveGiorno(d.getFullYear(), d.getMonth(), d.getDate())
}
export function chiaveDiOggi(oggi = new Date()) {
  return chiaveGiorno(oggi.getFullYear(), oggi.getMonth(), oggi.getDate())
}

// Raccoglie TUTTI i completamenti di TUTTE le schede, arricchiti coi nomi e
// raggruppati per giorno. Un completamento "dettagliato" (creato da una
// sessione) ha durata + esercizi; quello manuale no.
export function raccogliCompletamenti(schede) {
  const perGiorno = new Map()
  for (const scheda of schede) {
    for (const c of scheda.completamenti || []) {
      if (!c.data) continue
      const giorno = scheda.giorni.find((g) => g.id === c.giornoId)
      const voce = {
        // La chiave (lib/fotoAllenamento, chiaveAllenamento) e quella di prima.
        id: c.id,
        chiaveVecchia: c.chiaveVecchia,
        data: c.data,
        schedaId: c.schedaId || scheda.id,
        // Il giorno della scheda: al riepilogo di un allenamento vecchio
        // (components/Riepilogo) servono le sue note e se tenerlo.
        giornoId: c.giornoId,
        nomeScheda: c.nomeScheda || scheda.nome,
        nomeGiorno: c.nomeGiorno || giorno?.nome || 'Allenamento',
        settimana: c.settimana,
        durataSec: c.durataSec,
        esercizi: c.esercizi,
        nota: c.nota, // il commento scritto nel recap di fine allenamento
        // Numeri copiati dall'orologio a fine allenamento (se inseriti).
        calorieReali: c.calorieReali,
        fcMedia: c.fcMedia,
        fcMax: c.fcMax,
        // Chi lo vede: dal calendario si può ancora cambiare idea.
        visibilita: c.visibilita,
        // Cosa c'è sulla card del recap e in che ordine (lib/recapLayout).
        recap: c.recap,
        // La foto di sfondo del recap (lib/fotoAllenamento, `dividiFoto`).
        sfondo: c.sfondo,
        // La canzone dell'allenamento (lib/musica).
        musica: c.musica,
        // La playlist dell'allenamento (lib/ascolti).
        playlist: c.playlist,
        // La palette dello sfondo, scelta col dado (lib/recap, paletteFondo).
        colori: c.colori,
        // La figura, uomo o donna (lib/corpoImmagini).
        corpo: c.corpo,
        // La palestra dove ci si è allenati (lib/palestre).
        palestraId: c.palestraId,
        // Finito ma mai salvato (lib/session): il riepilogo chiede ancora "Salva".
        daSalvare: !!c.daSalvare,
        dettagliato: Array.isArray(c.esercizi) && c.esercizi.length > 0,
      }
      const k = chiaveDaData(c.data)
      if (!perGiorno.has(k)) perGiorno.set(k, [])
      perGiorno.get(k).push(voce)
    }
  }
  // Ordina i completamenti dello stesso giorno per orario.
  for (const arr of perGiorno.values()) {
    arr.sort((a, b) => new Date(a.data) - new Date(b.data))
  }
  return perGiorno
}

/**
 * Cosa c'è da fare oggi. Non naviga: dice COSA, e chi la chiama decide dove
 * portare (la home e il calendario aprono il recap in modi diversi).
 * Con una scheda in corso conta il suo PROGRAMMA (lib/pianoScheda, 41ª): la
 * scheda attiva e cosa tocca oggi; i saltati stanno a parte (lib/saltati).
 * `giornoId` c'è quando si può andare dritti a quell'allenamento (con la sua
 * `settimana`); senza, c'è da scegliere (qualcosa fuori dalla scheda) e si
 * apre la scheda. `riposo`: oggi è riposo.
 * @returns {{tipo:'sessione'|'fatto'|'scheda'|'consigliato', titolo:string, sub:string, schedaId?:string, giornoId?:string|null, riposo?:boolean}}
 */
export function cosaOggi({ schede, sessione, perGiorno, chiaveOggi }) {
  if (sessione) {
    return { tipo: 'sessione', titolo: sessione.nomeGiorno || 'Allenamento', sub: 'Riprendi la sessione in corso' }
  }
  const fatti = perGiorno.get(chiaveOggi)
  if (fatti?.length) {
    // Chi si allena due volte al giorno: dopo il primo si propone il prossimo
    // della scheda (`anche`), senza farlo passare dalla scheda.
    // Il prossimo: quello che resta di oggi (un doppio), se no il prossimo in programma.
    const inCorso = schedaInCorso(schede)
    const [a, m, g] = chiaveOggi.split('-').map(Number)
    const piano = inCorso && pianoScheda(inCorso.scheda, new Date(a, m, g, 12))
    const dopo = piano?.oggi?.tipo === 'workout' ? piano.oggi : piano?.prossimo
    const giorno = dopo?.giorno || inCorso?.stato.giornoCorrente
    return {
      tipo: 'fatto',
      titolo: fatti.map((c) => c.nomeGiorno).join(' + '),
      sub: `Fatto: ${fatti.map((c) => c.nomeGiorno).join(' + ')}`,
      anche: inCorso
        ? { schedaId: inCorso.scheda.id, giornoId: giorno.id, nome: giorno.nome, settimana: dopo?.settimana || inCorso.stato.settimana }
        : null,
    }
  }
  const corrente = schedaInCorso(schede)
  if (corrente) {
    const { scheda, stato } = corrente
    const [a, m, g] = chiaveOggi.split('-').map(Number)
    const piano = pianoScheda(scheda, new Date(a, m, g, 12))
    // Passato l'ultimo giorno in programma la scheda è finita, anche con
    // qualche saltato (quelli restano da recuperare, lib/saltati).
    if (piano?.finita) {
      return { tipo: 'finita', titolo: scheda.nome, sub: 'Hai finito la scheda: scegli la prossima', schedaId: scheda.id }
    }
    const oggiP = piano?.oggi
    const allenamento = oggiP?.tipo === 'workout' ? oggiP : null
    const giornoId = allenamento ? allenamento.giorno.id : !oggiP ? stato.giornoCorrente.id : null
    // Non ancora cominciata (Scheda.iniziaIl): come un riposo, si può guardare
    // la scheda o allenarsi lo stesso, e si dice quando parte.
    const daIniziare = piano?.daIniziare
    const riposo = !!daIniziare || oggiP?.tipo === 'rest'
    return {
      tipo: 'scheda',
      // Da fare è quello in programma OGGI (lib/pianoScheda): i saltati hanno
      // il loro elenco. Di diverso c'è il riposo, e qualcosa fuori scheda.
      titolo: daIniziare
        ? scheda.nome
        : riposo
          ? 'Riposo'
          : oggiP?.tipo === 'esterno'
            ? oggiP.nome
            : (allenamento?.giorno || stato.giornoCorrente).nome,
      sub: messaggioOggi(scheda, stato, piano) || `${stato.giornoCorrente.nome} · Sett ${stato.settimana} · ${scheda.nome}`,
      schedaId: scheda.id,
      giornoId,
      settimana: allenamento?.settimana || piano?.settimana || stato.settimana,
      riposo,
      // Nel riposo la card dice solo il prossimo: quale e quando.
      prossimo: daIniziare
        ? {
            nome: stato.giornoCorrente.nome,
            quando: new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(daIniziare),
          }
        : riposo && piano.prossimo
          ? {
              nome: nomeGiornata(piano.prossimo),
              quando: new Intl.DateTimeFormat('it-IT', { weekday: 'long' }).format(piano.prossimo.data),
            }
          : null,
    }
  }
  // La scheda attiva c'è ma è finita: lo si dice, invece di proporre altro.
  const finita = schedaAttivaOra(schede)
  if (finita) {
    return { tipo: 'finita', titolo: finita.nome, sub: 'Hai finito la scheda: scegli la prossima', schedaId: finita.id }
  }
  const labels = gruppiConsigliati(analizzaStorico(schede), 2).map((g) => gruppoDi(g)?.label || g)
  return {
    tipo: 'consigliato',
    titolo: labels.length ? labels.join(' + ') : 'Su misura',
    sub: labels.length ? `Consiglio: ${labels.join(' + ')}` : 'Crea un allenamento su misura',
  }
}

/**
 * I sette giorni della settimana di `oggi` (da lunedì), con quanti
 * allenamenti in ciascuno. Per il riquadro "Settimana" della home.
 */
// `storico` (storicoProgramma): i giorni passati come nel calendario.
export function settimanaDi(perGiorno, oggi = new Date(), piano = null, storico = null) {
  const lun = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - ((oggi.getDay() + 6) % 7))
  const kOggi = chiaveDiOggi(oggi)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(lun.getFullYear(), lun.getMonth(), lun.getDate() + i)
    const k = chiaveGiorno(d.getFullYear(), d.getMonth(), d.getDate())
    const fatti = perGiorno.get(k)?.length || 0
    return {
      chiave: k,
      giorno: d.getDate(),
      fatti,
      oggi: k === kOggi,
      passato: k !== kOggi && d < oggi,
      previsto: fatti ? null : giornataDelCalendario(d, piano, storico, oggi),
      anello: anelloDi(perGiorno.get(k)),
    }
  })
}

// I colori di un giorno allenato: i gruppi muscolari (lib/muscoli) degli
// esercizi SVOLTI, cioe' con almeno una serie chiusa — un cardio della scheda
// saltato non colora niente, come nel recap (gruppiAllenati) — ognuno con la
// sua quota (3 esercizi di petto e 1 di bicipiti: 0.75 e 0.25).
// ⚠️ I gruppi sono quelli di gruppiEsercizio, come nel recap: non solo
// e.gruppo, che e' il primo e basta — un dip colora petto E tricipiti, e un
// esercizio senza gruppo scritto prende quelli indovinati dal nome.
export function spicchiDi(completamenti) {
  const conti = new Map()
  for (const c of completamenti || [])
    for (const e of c.esercizi || []) {
      if (!(serieFatte(e) > 0)) continue
      for (const id of gruppiEsercizio(e)) {
        const gr = gruppoDi(id)
        if (gr) conti.set(gr.colore, (conti.get(gr.colore) || 0) + 1)
      }
    }
  const tot = [...conti.values()].reduce((a, b) => a + b, 0)
  return [...conti].map(([colore, n]) => ({ colore, quota: n / tot }))
}

// L'anello di un giorno allenato: uno spicchio per gruppo, grande quanto i suoi
// esercizi (spicchiDi) — lo stesso codice della figura del corpo e della
// legenda della scheda. Un allenamento segnato a mano non ha esercizi: allora
// niente spicchi e l'anello e' del colore dell'app.
export function anelloDi(completamenti) {
  const spicchi = spicchiDi(completamenti)
  if (spicchi.length === 0) return undefined
  let da = 0
  const pezzi = spicchi.map(({ colore, quota }) => {
    const a = da + quota * 100
    const s = `${colore} ${+da.toFixed(2)}% ${+a.toFixed(2)}%`
    da = a
    return s
  })
  return `conic-gradient(${pezzi.join(', ')})`
}

// Le classi di un giorno (index.css, .cal-day): le stesse nel calendario e
// nella settimana della home, che devono leggersi allo stesso modo.
export function classeGiorno({ fatto, oggi, previsto, passato }) {
  return (
    'cal-day' +
    (fatto ? ' done' : '') +
    (oggi ? ' today' : '') +
    (previsto?.recuperabile
      ? ' recuperabile'
      : previsto?.saltato
      ? ' saltato'
      : previsto?.ritardo
        ? ' ritardo'
        : previsto?.tipo === 'pausa'
          ? ' pausa'
          : previsto?.tipo === 'workout' || previsto?.tipo === 'esterno'
        ? ' previsto'
        : previsto
          ? ' riposo'
          : '') +
    (previsto?.anticipato ? ' anticipato' : '') +
    (!fatto && !oggi && !previsto ? (passato ? ' passato' : ' futuro') : '')
  )
}
