import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// Come le altre prove: i moduli di src/ importano senza estensione (Vite li
// risolve, Node no), quindi un loader minimo aggiunge `.js`.
register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(spec, ctx, next) {
        try { return await next(spec, ctx) }
        catch (e) {
          if (spec.startsWith('.') && !spec.endsWith('.js')) return next(spec + '.js', ctx)
          throw e
        }
      }`),
)

// Il programma della scheda sul calendario (lib/pianoScheda): cosa tocca ogni
// giorno, e cosa si è saltato.
const { chiaveData, pianoScheda, messaggioOggi, schedaInCorso } = await import('../src/lib/pianoScheda.js')
const { statoScheda } = await import('../src/lib/progression.js')

const A = { id: 'a', tipo: 'workout', nome: 'A' }
const B = { id: 'b', tipo: 'workout', nome: 'B' }
const C = { id: 'c', tipo: 'workout', nome: 'C' }
const R = (id) => ({ id, tipo: 'rest', nome: 'Rest' })

// Ottobre 2026: lunedì 5, mercoledì 7, venerdì 9, lunedì 12.
const il = (g, ore = 18) => new Date(2026, 9, g, ore)

function scheda(over = {}) {
  return {
    id: 's1',
    nome: 'Forza',
    numeroSettimane: 4,
    settimanaCorrente: 1,
    giorniSettimana: [],
    giorni: [A, B, C],
    completamenti: [],
    creataIl: il(1).toISOString(),
    ...over,
  }
}
const fatto = (giornoId, g) => ({ settimana: 1, giornoId, data: il(g).toISOString() })
const cosa = (p, g) => {
  const x = p.previsto(il(g, 9))
  if (!x) return '-'
  return (x.tipo === 'rest' ? 'R' : x.tipo === 'esterno' ? x.nome : x.giorno.nome) + (x.saltato ? '!' : '')
}

test('con i giorni della settimana: allenamenti in ordine sui chip, il resto riposo', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(6, 9))
  assert.deepEqual([6, 7, 8, 9, 10, 11, 12].map((g) => cosa(p, g)), ['R', 'B', 'R', 'C', 'R', 'R', 'A'])
  assert.deepEqual(p.saltati, [])
  assert.match(messaggioOggi(s, statoScheda(s), p), /^Oggi riposo · prossimo: B mercoledì/)
})

test('saltato e oggi riposo: oggi resta riposo, il saltato va fra quelli da recuperare', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(8, 9)) // giovedì: mercoledì B non fatto
  assert.equal(cosa(p, 7), 'B!')
  assert.equal(p.oggi.tipo, 'rest')
  assert.deepEqual(p.saltati.map((x) => [x.giorno.id, x.chiave, x.settimana]), [['b', `${chiaveData(il(7))}:b`, 1]])
  assert.equal(messaggioOggi(s, statoScheda(s), p), 'Oggi riposo · prossimo: C venerdì')
})

test('saltato e oggi un altro allenamento: oggi tocca quello di oggi', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(9, 9)) // venerdì: in programma C
  assert.equal(p.oggi.giorno.id, 'c')
  assert.equal(messaggioOggi(s, statoScheda(s), p), 'C · Sett 1 · Forza')
  assert.deepEqual(p.saltati.map((x) => x.giorno.id), ['b'])
})

test('fatto più tardi nella stessa settimana: vale per il suo giorno, non è saltato', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 8)] })
  const p = pianoScheda(s, il(9, 9))
  assert.deepEqual(p.saltati, [])
  assert.equal(cosa(p, 9), 'C')
  assert.equal(cosa(p, 12), 'A')
})

// Il caso dell'utente (2026-12-02): saltato l'ultimo giorno della settimana e
// già cominciata quella dopo. Prima la Home riproponeva C per sempre.
test('saltato l\'ultimo della settimana e cominciata la dopo: tocca la settimana nuova, C è da recuperare', () => {
  const s = scheda({
    giorniSettimana: [0, 2, 4],
    completamenti: [fatto('a', 5), fatto('b', 7), fatto('a', 12)], // tutti "settimana 1", come allora
  })
  const p = pianoScheda(s, il(14, 9)) // mercoledì 14
  assert.equal(p.oggi.giorno.id, 'b')
  assert.equal(p.oggi.settimana, 2)
  assert.equal(p.settimana, 2)
  assert.deepEqual(p.saltati.map((x) => [x.giorno.id, x.settimana]), [['c', 1]])
  // Lunedì 12 era A della settimana 2, fatto: niente saltati lì.
  assert.equal(cosa(p, 12), '-')
  // Recuperato C: sparisce dai saltati, e oggi resta B.
  const r = { ...s, completamenti: [...s.completamenti, { settimana: 1, giornoId: 'c', data: il(13).toISOString(), recupera: p.saltati[0].chiave }] }
  const q = pianoScheda(r, il(14, 9))
  assert.deepEqual(q.saltati, [])
  assert.equal(q.oggi.giorno.id, 'b')
})

test('allineaAlCalendario: la scheda passa alla settimana di oggi e ci porta gli allenamenti di questa', async () => {
  const { allineaAlCalendario } = await import('../src/lib/pianoScheda.js')
  const s = scheda({
    giorniSettimana: [0, 2, 4],
    settimanaCorrente: 2,
    // Settimana 1 (28 set–4 ott) finita; settimana 2: A e B, C saltato; poi A lunedì 12, segnato ancora 2.
    completamenti: [
      { settimana: 1, giornoId: 'a', data: new Date(2026, 8, 28, 18).toISOString() },
      { settimana: 1, giornoId: 'b', data: new Date(2026, 8, 30, 18).toISOString() },
      { settimana: 1, giornoId: 'c', data: il(2).toISOString() },
      { ...fatto('a', 5), settimana: 2 },
      { ...fatto('b', 7), settimana: 2 },
      { ...fatto('a', 12), settimana: 2 },
    ],
  })
  const a = allineaAlCalendario(s, il(13, 9))
  assert.equal(a.settimanaCorrente, 3)
  assert.equal(a.partenza, chiaveData(new Date(2026, 8, 28)))
  assert.deepEqual(a.completamenti.map((c) => c.settimana), [1, 1, 1, 2, 2, 3])
  assert.equal(statoScheda(a).giornoCorrente.id, 'b')
  // Già allineata: non cambia niente (e non si risalva).
  assert.equal(allineaAlCalendario(a, il(13, 9)), a)
  // Mai cominciata: niente da scrivere.
  const nuova = scheda({ giorniSettimana: [0, 2, 4] })
  assert.equal(allineaAlCalendario(nuova, il(13, 9)), nuova)
})

test('una settimana intera senza allenarsi: si va avanti lo stesso, e i suoi sono saltati', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 7), fatto('c', 9)] })
  const p = pianoScheda(s, il(19, 9)) // lunedì 19: la settimana 12-18 non si è fatto niente
  assert.equal(p.oggi.giorno.id, 'a')
  assert.equal(p.oggi.settimana, 3)
  assert.deepEqual(p.saltati.map((x) => x.giorno.id), ['a', 'b', 'c'])
})

test('finita la settimana in anticipo si può già cominciare la dopo', () => {
  // A B C lun-mer, poi A giovedì: è l'A della settimana 2, e lunedì 12 resta libero.
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 6), fatto('c', 7), { ...fatto('a', 8), settimana: 2 }] })
  const p = pianoScheda(s, il(10, 9))
  assert.deepEqual(p.saltati, [])
  assert.equal(p.previsto(il(12)).anticipato, true)
  assert.equal(cosa(p, 14), 'B')
})

test('conSettimana: "riparti dalla 3" vale da questa settimana', async () => {
  const { conSettimana } = await import('../src/lib/pianoScheda.js')
  const s = conSettimana(scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] }), 3, il(14, 9))
  assert.equal(s.settimanaCorrente, 3)
  const p = pianoScheda(s, il(14, 9))
  assert.equal(p.settimana, 3)
  assert.equal(cosa(p, 12), 'A!')
})

test('senza chip vale la sequenza della scheda, con i suoi Rest', () => {
  const s = scheda({ giorni: [A, R('r1'), B, R('r2'), C, R('r3'), R('r4')], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(6, 9))
  assert.deepEqual([6, 7, 8, 9, 10, 11, 12].map((g) => cosa(p, g)), ['R', 'B', 'R', 'C', 'R', 'R', 'A'])
})

test('mai cominciata: il programma parte oggi e non c’è niente di saltato', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4] })
  const p = pianoScheda(s, il(7, 9)) // creata giovedì 1, oggi mercoledì
  assert.deepEqual(p.saltati, [])
  assert.equal(p.oggi.giorno.id, 'a')
  assert.equal(cosa(p, 5), '-')
})

test('il programma finisce con la scheda', () => {
  const s = scheda({ numeroSettimane: 1, giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(6, 9))
  assert.equal(cosa(p, 9), 'C')
  assert.equal(cosa(p, 10), '-')
  assert.equal(cosa(p, 12), '-')
})

test('la scheda in corso è quella usata per ultima', () => {
  const vecchia = scheda({ id: 'v', completamenti: [fatto('a', 2)] })
  const nuova = scheda({ id: 'n', creataIl: il(4).toISOString() })
  assert.equal(schedaInCorso([vecchia, nuova]).scheda.id, 'n')
  assert.equal(schedaInCorso([{ ...nuova, libera: true }, vecchia]).scheda.id, 'v')
})

test('salvata non attiva e mai usata: non diventa lei quella in corso', () => {
  const salvata = scheda({ id: 'pt-1', attiva: false, creataIl: il(4).toISOString() })
  assert.equal(schedaInCorso([salvata]), null)
  const vecchia = scheda({ id: 'v', completamenti: [fatto('a', 2)] })
  assert.equal(schedaInCorso([vecchia, salvata]).scheda.id, 'v')
})

test('iniziaIl: il programma comincia quel giorno, senza saltati prima', () => {
  const iso = (g) => chiaveData(il(g))
  const fra = pianoScheda(scheda({ iniziaIl: iso(8) }), il(3))
  assert.equal(fra.oggi, null)
  assert.deepEqual(fra.saltati, [])
  assert.equal(chiaveData(fra.daIniziare), iso(8))
  assert.equal(cosa(fra, 7), '-')
  assert.notEqual(cosa(fra, 8), '-')
  assert.match(messaggioOggi(scheda(), statoScheda(scheda()), fra), /Forza inizia/)
  // Già passato: si comincia da oggi, come senza.
  const passato = pianoScheda(scheda({ iniziaIl: iso(1) }), il(3))
  assert.equal(passato.daIniziare, null)
  assert.deepEqual(passato.saltati, [])
  assert.notEqual(passato.oggi, null)
  // Allenato prima del giorno: non toglie niente, si parte comunque da A.
  const prima = scheda({ iniziaIl: iso(8), completamenti: [fatto('a', 2)] })
  const anticipata = pianoScheda(prima, il(3))
  assert.equal(chiaveData(anticipata.daIniziare), iso(8))
  assert.equal(cosa(anticipata, 8), 'A')
  assert.equal(statoScheda(prima).giornoCorrente.id, 'a')
  assert.equal(statoScheda(prima).fattiSettimana, 0)
  // Dal giorno d'inizio in poi conta.
  const dentro = scheda({ iniziaIl: iso(8), completamenti: [fatto('a', 2), fatto('a', 8)] })
  assert.equal(statoScheda(dentro).giornoCorrente.id, 'b')
})

// -- le modifiche a mano (Scheda.programma) ----------------------------------
const { conModifica } = await import('../src/lib/pianoScheda.js')

test('un altro allenamento della scheda al posto di quello in programma', () => {
  // Mercoledì C invece di B: B scivola a venerdì, e il C di questo giro è fatto.
  const s = conModifica(scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] }), il(7), { tipo: 'giorno', giornoId: 'c' })
  const p = pianoScheda(s, il(6, 9))
  assert.deepEqual([7, 9, 12, 14].map((g) => cosa(p, g)), ['C', 'B', 'A', 'B'])
  assert.equal(p.previsto(il(7)).modificato.tipo, 'giorno')
})

test('un allenamento fuori dalla scheda: quello in programma scivola', () => {
  const s = conModifica(scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] }), il(7), { tipo: 'altro', nome: 'Calcetto' })
  const p = pianoScheda(s, il(7, 9))
  assert.equal(p.oggi.tipo, 'esterno')
  assert.equal(messaggioOggi(s, statoScheda(s), p), 'Oggi: Calcetto')
  assert.equal(cosa(p, 9), 'B')
})

test('senza chip: un riposo cambiato si consuma, un allenamento scivola', () => {
  const base = scheda({ giorni: [A, R('r1'), B, R('r2'), C], completamenti: [fatto('a', 5)] })
  // martedì 6 era riposo: messo Calcetto, mercoledì resta B
  const p1 = pianoScheda(conModifica(base, il(6), { tipo: 'altro', nome: 'Calcetto' }), il(6, 9))
  assert.deepEqual([6, 7, 8].map((g) => cosa(p1, g)), ['Calcetto', 'B', 'R'])
  // mercoledì 7 era B: messo riposo, B passa a giovedì
  const p2 = pianoScheda(conModifica(base, il(7), { tipo: 'riposo' }), il(6, 9))
  assert.deepEqual([6, 7, 8, 9].map((g) => cosa(p2, g)), ['R', 'R', 'B', 'R'])
})

test('tornare al programma toglie la modifica', () => {
  const s = conModifica(scheda(), il(7), { tipo: 'riposo' })
  assert.deepEqual(Object.keys(conModifica(s, il(7), null).programma), [])
})

test('una scheda archiviata non è più quella in corso né dà i giorni di allenamento', async () => {
  const { giorniAllenamentoSettimanali } = await import('../src/lib/consiglio.js')
  const giorni = [{ id: 'a', tipo: 'workout', esercizi: [] }]
  const base = { giorni, completamenti: [], numeroSettimane: 4, settimanaCorrente: 1, giorniSettimana: [0, 2] }
  const attiva = { ...base, id: 'x', nome: 'X', creataIl: '2026-01-01T00:00:00Z' }
  const archiviata = { ...base, id: 'y', nome: 'Y', creataIl: '2026-02-01T00:00:00Z', archiviata: true, giorniSettimana: [4] }
  assert.equal(schedaInCorso([attiva, archiviata]).scheda.id, 'x')
  assert.equal(schedaInCorso([archiviata]), null)
  assert.deepEqual([...giorniAllenamentoSettimanali([attiva, archiviata])].sort(), [0, 2])
})

test('la scheda attiva: quella scelta, anche se un\'altra è stata usata dopo', async () => {
  const { schedaAttivaOra } = await import('../src/lib/pianoScheda.js')
  const { cosaOggi } = await import('../src/lib/oggi.js')
  const giorni = [{ id: 'a', nome: 'A', tipo: 'workout', esercizi: [] }, { id: 'b', nome: 'B', tipo: 'workout', esercizi: [] }]
  const base = { giorni, numeroSettimane: 4, settimanaCorrente: 1, giorniSettimana: [] }
  const scelta = { ...base, id: 'x', nome: 'X', attiva: true, completamenti: [] }
  const usata = { ...base, id: 'y', nome: 'Y', completamenti: [{ settimana: 1, giornoId: 'a', data: '2026-10-01T10:00:00Z' }] }

  assert.equal(schedaInCorso([scelta, usata]).scheda.id, 'x')
  // L'obiettivo della settimana viene dalla stessa scheda.
  assert.equal(schedaInCorso([scelta, usata]).stato.totaliSettimana, 2)
  // Mai scelta nessuna: vale quella usata per ultima.
  assert.equal(schedaInCorso([{ ...scelta, attiva: false }, usata]).scheda.id, 'y')
  // Scelta e poi archiviata: nessuna, finché non se ne sceglie un'altra.
  assert.equal(schedaAttivaOra([{ ...scelta, archiviata: true }, usata]), null)

  // Attiva ma finita: la Home lo dice invece di proporre altro.
  const finita = {
    ...scelta,
    numeroSettimane: 1,
    completamenti: [{ settimana: 1, giornoId: 'a', data: '2026-10-02T10:00:00Z' }, { settimana: 1, giornoId: 'b', data: '2026-10-03T10:00:00Z' }],
  }
  const o = cosaOggi({ schede: [finita, usata], sessione: null, perGiorno: new Map(), chiaveOggi: '2026-9-9' })
  assert.equal(o.tipo, 'finita')
  assert.equal(o.schedaId, 'x')
})

// --- saltato e lasciato perdere (55ª): A B [salto C] D, poi si ricomincia da A
const D = { id: 'd', tipo: 'workout', nome: 'D' }

test('saltato C e fatto D: finché non si ricomincia, C resta da recuperare', () => {
  const s = scheda({
    giorni: [A, B, C, D],
    completamenti: [fatto('a', 1), fatto('b', 2), fatto('d', 4)],
  })
  assert.equal(statoScheda(s).giornoCorrente.id, 'c')
  // Rifare C è il recupero: il giro si chiude e la settimana è completa.
  const recuperato = { ...s, completamenti: [...s.completamenti, fatto('c', 5)] }
  assert.equal(statoScheda(recuperato).settimanaCompletata, true)
})

test('saltato C, fatto D e poi ricominciato da A: C è perso, si va avanti con B, C, D', () => {
  const s = scheda({
    giorni: [A, B, C, D],
    completamenti: [fatto('a', 1), fatto('b', 2), fatto('d', 4), fatto('a', 5)],
  })
  const st = statoScheda(s)
  assert.equal(st.giornoCorrente.id, 'b')
  assert.equal(st.fattiSettimana, 1)
  assert.equal(st.settimanaCompletata, false)
  // Il calendario va avanti: B, C, D; C del giro prima è fra i saltati.
  const p = pianoScheda(s, il(6, 9))
  assert.deepEqual(p.saltati.map((x) => x.giorno.id), ['c'])
  assert.deepEqual([6, 7, 8].map((g) => cosa(p, g)), ['B', 'C', 'D'])
  assert.doesNotMatch(messaggioOggi(s, st, p) || '', /saltato/)

  // Il giro nuovo finisce solo con D, non appena "tutti i giorni" hanno un fatto.
  const conC = { ...s, completamenti: [...s.completamenti, fatto('b', 6), fatto('c', 7)] }
  assert.equal(statoScheda(conC).giornoCorrente.id, 'd')
  assert.equal(statoScheda(conC).settimanaCompletata, false)
})

test('rifare un giorno senza averne saltati non è un giro nuovo', () => {
  const s = scheda({ giorni: [A, B, C, D], completamenti: [fatto('a', 1), fatto('b', 2), fatto('a', 3)] })
  assert.equal(statoScheda(s).giornoCorrente.id, 'c')
  assert.equal(statoScheda(s).fattiSettimana, 2)
})

test('due giorni a settimana e quattro allenamenti: A B, poi C D la settimana dopo', () => {
  const D = { id: 'd', tipo: 'workout', nome: 'D' }
  // Lunedì e giovedì.
  const p = pianoScheda(scheda({ giorniSettimana: [0, 3], giorni: [A, B, C, D] }), il(5, 8))
  const nomi = [5, 8, 12, 15].map((g) => p.previsto(il(g)).giorno?.nome)
  assert.deepEqual(nomi, ['A', 'B', 'C', 'D'])
  assert.equal(p.previsto(il(6)).tipo, 'rest')
})

// -- due allenamenti lo stesso giorno (Scheda.doppi) --------------------------
const { nomeGiornata } = await import('../src/lib/pianoScheda.js')
const doppio = (p, g) => {
  const x = p.previsto(il(g, 9))
  return !x ? '-' : x.tipo === 'workout' ? nomeGiornata(x) : 'R'
}

test('un giorno ×2 prende due allenamenti di fila', () => {
  const s = scheda({ giorni: [A, B, C, D], giorniSettimana: [0, 2, 4], doppi: [0] })
  const p = pianoScheda(s, il(5, 9)) // lunedì, mai cominciata
  assert.deepEqual([5, 6, 7, 8, 9, 12].map((g) => doppio(p, g)), ['A + B', 'R', 'C', 'R', 'D', 'A + B'])
  assert.equal(messaggioOggi(s, statoScheda(s), p), 'A + B · Sett 1 · Forza')
})

test('fatto solo il primo del doppio: il secondo è saltato, il programma non scivola', () => {
  const s = scheda({ giorni: [A, B, C, D], giorniSettimana: [0, 2, 4], doppi: [0], completamenti: [fatto('a', 5)] })
  const p = pianoScheda(s, il(6, 9))
  assert.deepEqual(p.saltati.map((x) => x.giorno.id), ['b'])
  assert.deepEqual([7, 9, 12].map((g) => doppio(p, g)), ['C', 'D', 'A + B'])
})

test('un doppio a fine scheda prende solo quello che resta', () => {
  const s = scheda({ numeroSettimane: 1, giorniSettimana: [0, 2, 4], doppi: [0] })
  const p = pianoScheda(s, il(7, 9)) // mercoledì: A, venerdì B, lunedì solo C
  assert.deepEqual([7, 9, 12, 14].map((g) => doppio(p, g)), ['A', 'B', 'C', '-'])
})

// La storia (storicoProgramma): un saltato resta anche dopo essersi riallenati.
const { storicoProgramma, conPausa, numeroGiorno } = await import('../src/lib/pianoScheda.js')
const stati = (s, oggi) =>
  Object.fromEntries([...storicoProgramma(s, il(oggi, 9))].map(([n, x]) => [new Date(n * 86400000).getUTCDate(), x.stato]))

test('storia: saltato resta, fatto più tardi nella settimana è in ritardo', () => {
  // Lun/Mer/Ven. A lun 5; B mercoledì 7 saltato e fatto giovedì 8; C ven 9 saltato, A lun 12 (settimana 2).
  const s = scheda({
    giorniSettimana: [0, 2, 4],
    completamenti: [fatto('a', 5), fatto('b', 8), { settimana: 2, giornoId: 'a', data: il(12).toISOString() }],
    settimanaCorrente: 2,
  })
  assert.deepEqual(stati(s, 13), { 7: 'ritardo', 9: 'saltato' })
  assert.equal(storicoProgramma(s, il(13, 9)).get(numeroGiorno(il(7))).fattoIl, numeroGiorno(il(8)))
})

test('storia: una pausa non fa saltati e il programma riprende da dove era', () => {
  const s = conPausa(scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] }), il(6), il(10))
  assert.deepEqual(stati(s, 12), { 6: 'pausa', 7: 'pausa', 8: 'pausa', 9: 'pausa', 10: 'pausa' })
  // Lunedì 12 tocca B, quello dopo A.
  assert.equal(cosa(pianoScheda(s, il(12, 9)), 12), 'B')
  assert.equal(numeroGiorno(il(12)) - numeroGiorno(il(5)), 7)
})

test('storia: saltato e mai rifatto nello stesso giro resta saltato, anche se la settimana non si chiude', () => {
  // Lun/Mer/Ven. A lun 5, B mer 7 saltato, C ven 9; poi si ricomincia: A lun 12, B mer 14 (stessa settimana 1).
  const s = scheda({
    giorniSettimana: [0, 2, 4],
    completamenti: [fatto('a', 5), fatto('c', 9), fatto('a', 12), fatto('b', 14)],
  })
  assert.equal(stati(s, 15)[7], 'saltato')
})

test('anticipato: fatto in un giorno di riposo, il giorno in programma resta libero', () => {
  // Lun/Mer/Ven. A lun 5, B anticipato a martedì 6: mercoledì 7 libero, C venerdì 9.
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 6)] })
  const p = pianoScheda(s, il(8, 9))
  assert.equal(cosa(p, 9), 'C')
  assert.deepEqual(stati(s, 8), { 7: 'anticipato' })
  // La freccia: da mercoledì 7 (in programma) a martedì 6 (fatto).
  assert.equal(storicoProgramma(s, il(8, 9)).get(numeroGiorno(il(7))).fattoIl, numeroGiorno(il(6)))
  // Recuperare un saltato in un giorno di riposo NON è anticipare.
  const r = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 2), fatto('b', 6)] })
  assert.equal(cosa(pianoScheda(r, il(6, 20)), 7), 'C')
})

test('in ritardo in un giorno di riposo non è anticipare: il lunedì dopo resta allenamento', () => {
  // Lun/Mer/Ven. A lun 5, B (di mercoledì) fatto venerdì 9, C (di venerdì) fatto domenica 11.
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 9), fatto('c', 11)] })
  const p = pianoScheda(s, il(12, 9))
  assert.equal(p.oggi.tipo, 'workout')
  // Invece A, B, C in settimana e A di nuovo domenica: lunedì è libero.
  const t = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 7), fatto('c', 9), fatto('a', 11)] })
  assert.equal(pianoScheda(t, il(12, 9)).oggi.tipo, 'rest')
})

test('storia: rifatto la settimana dopo non è in ritardo, è saltato', () => {
  // Lun/Mer/Ven. A lun 5, B mer 7, C ven 9 saltato e fatto lunedì 12 (stesso giro, settimana dopo).
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 7), fatto('c', 12)] })
  assert.equal(stati(s, 13)[9], 'saltato')
  // Fatto sabato 10, invece, è in ritardo.
  const t = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('b', 7), fatto('c', 10)] })
  assert.equal(stati(t, 13)[9], 'ritardo')
})

test('storia: non ancora fatto ma di questa settimana è recuperabile, poi saltato', () => {
  // Lun/Mer/Ven. A lun 5, B mer 7 non fatto: venerdì 9 si fa ancora in tempo, lunedì 12 no.
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  assert.equal(stati(s, 9)[7], 'recuperabile')
  assert.equal(stati(s, 12)[7], 'saltato')
})

test('storia: saltato e poi fatto altro, ma la settimana non è finita: ancora recuperabile', () => {
  // Lun/Mer/Ven. A lun 5, B mer 7 non fatto, C ven 9: sabato B si fa ancora in tempo, lunedì no.
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5), fatto('c', 9)] })
  assert.equal(stati(s, 10)[7], 'recuperabile')
  assert.equal(stati(s, 12)[7], 'saltato')
})

test('un allenamento libero al posto di B: B conta come fatto, niente saltato; tolto, B torna saltato', async () => {
  const { senzaSostituto, isCompletato } = await import('../src/lib/progression.js')
  // Lun A fatto; mer al posto di B un allenamento libero (sta nella scheda libera, qui solo il segno).
  const s = scheda({
    giorniSettimana: [0, 2, 4],
    completamenti: [fatto('a', 5)],
    sostituiti: [{ allenamento: 'lib1', ...fatto('b', 7) }],
  })
  const p = pianoScheda(s, il(8, 9)) // giovedì
  assert.equal(cosa(p, 7), '-')
  assert.deepEqual(p.saltati, [])
  assert.equal(statoScheda(s).giornoCorrente.id, 'c')
  assert.equal(isCompletato(s, 1, 'b'), true)
  assert.equal(cosa(p, 9), 'C')
  // "In più" (o l'allenamento libero cancellato): la scheda torna com'era.
  const via = senzaSostituto(s, 'lib1')
  assert.equal(cosa(pianoScheda(via, il(8, 9)), 7), 'B!')
  assert.equal(statoScheda(via).giornoCorrente.id, 'b')
})

// Il caso dell'utente (2026-12-04): saltato B mercoledì, recuperato giovedì
// dall'elenco. È della settimana in corso: deve contare come fatto in questa.
test('recupero di un saltato della settimana in corso: conta fatto in questa settimana', () => {
  const s = scheda({ giorniSettimana: [0, 2, 4], completamenti: [fatto('a', 5)] })
  const [x] = pianoScheda(s, il(8, 9)).saltati
  assert.deepEqual([x.giorno.id, x.settimana], ['b', 1])
  const r = { ...s, completamenti: [...s.completamenti, { settimana: x.settimana, giornoId: 'b', data: il(8).toISOString(), recupera: x.chiave }] }
  assert.equal(statoScheda(r).giornoCorrente.id, 'c')
  assert.deepEqual(pianoScheda(r, il(9, 9)).saltati, [])
})
