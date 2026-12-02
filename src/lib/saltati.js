// ---------------------------------------------------------------------------
// Gli allenamenti SALTATI DA RECUPERARE, e quelli lasciati perdere.
//
// Dalla 183ª il programma segue il calendario (lib/pianoScheda): un
// allenamento in programma in un giorno passato e non fatto è saltato, e la
// Home lo mette nell'elenco "Allenamenti da recuperare". Farlo da lì è un
// RECUPERO (il completamento porta `recupera` = la chiave del posto saltato):
// vale per quel posto e non tocca l'allenamento di oggi.
// "Lascialo perdere" lo toglie dall'elenco (nel calendario resta saltato).
//
// ⚠️ Solo quelli degli ultimi GIORNI_MEMORIA giorni: uno storico di mesi
// tirerebbe fuori decine di saltati che nessuno ricorda.
//
// Le scelte stanno nella scheda (`Scheda.saltati`, nei `dati`, come
// `programma`): niente colonne nuove nel database.
//   Scheda.saltati = { [chiave]: { stato: 'tolto', il: ISO } }
//   chiave = 'AAAA-MM-GG:<giornoId>' (prima della 183ª era un'altra: quelle
//   vecchie non trovano più niente e restano lì, innocue).
// ---------------------------------------------------------------------------

import { numeroGiorno, pianoScheda } from './pianoScheda'

/** Per quanti giorni un saltato resta da recuperare. */
export const GIORNI_MEMORIA = 21

/**
 * Gli allenamenti saltati ancora da recuperare, dal più vecchio.
 * @returns {{chiave:string, data:Date, giorno:object, settimana:number}[]}
 */
export function saltatiDaRecuperare(scheda, oggi = new Date()) {
  const piano = pianoScheda(scheda, oggi)
  if (!piano) return []
  const limite = numeroGiorno(oggi) - GIORNI_MEMORIA
  const scelte = scheda.saltati || {}
  return piano.saltati.filter((x) => x.n >= limite && scelte[x.chiave]?.stato !== 'tolto')
}

/** La scheda con la scelta fatta su un saltato (`stato` null = di nuovo da recuperare). */
export function conScelta(scheda, chiave, stato) {
  const saltati = { ...(scheda.saltati || {}) }
  if (stato) saltati[chiave] = { stato, il: new Date().toISOString() }
  else delete saltati[chiave]
  return { ...scheda, saltati }
}
