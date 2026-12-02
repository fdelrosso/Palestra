import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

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

// Gli allenamenti saltati da recuperare (lib/saltati), dal programma sul calendario.
const { saltatiDaRecuperare, conScelta, GIORNI_MEMORIA } = await import('../src/lib/saltati.js')

const A = { id: 'a', tipo: 'workout', nome: 'A' }
const B = { id: 'b', tipo: 'workout', nome: 'B' }
const C = { id: 'c', tipo: 'workout', nome: 'C' }
// Ottobre 2026: lunedì 5, mercoledì 7, venerdì 9, lunedì 12.
const il = (g, ore = 18) => new Date(2026, 9, g, ore)
const fatto = (giornoId, g, extra = {}) => ({ settimana: 1, giornoId, data: il(g).toISOString(), ...extra })
const scheda = (completamenti) => ({
  id: 's1',
  nome: 'Forza',
  numeroSettimane: 8,
  settimanaCorrente: 1,
  giorniSettimana: [0, 2, 4],
  giorni: [A, B, C],
  completamenti,
})

test('saltato C venerdì e cominciata la settimana dopo: C è da recuperare', () => {
  const s = scheda([fatto('a', 5), fatto('b', 7), fatto('a', 12)])
  const x = saltatiDaRecuperare(s, il(13, 9))
  assert.deepEqual(x.map((v) => [v.giorno.id, v.settimana]), [['c', 1]])
})

test('lasciato perdere sparisce; ripensato, torna', () => {
  const s = scheda([fatto('a', 5), fatto('b', 7), fatto('a', 12)])
  const [c] = saltatiDaRecuperare(s, il(13, 9))
  const tolto = conScelta(s, c.chiave, 'tolto')
  assert.deepEqual(saltatiDaRecuperare(tolto, il(13, 9)), [])
  assert.equal(saltatiDaRecuperare(conScelta(tolto, c.chiave, null), il(13, 9)).length, 1)
})

test('recuperato sparisce', () => {
  const s = scheda([fatto('a', 5), fatto('b', 7), fatto('a', 12)])
  const [c] = saltatiDaRecuperare(s, il(13, 9))
  const r = { ...s, completamenti: [...s.completamenti, fatto('c', 13, { recupera: c.chiave })] }
  assert.deepEqual(saltatiDaRecuperare(r, il(14, 9)), [])
})

test(`un saltato di più di ${GIORNI_MEMORIA} giorni fa non si ricorda più`, () => {
  const s = scheda([fatto('a', 5), fatto('b', 7)])
  assert.equal(saltatiDaRecuperare(s, il(12, 9)).length, 1)
  const tardi = new Date(2026, 9, 9 + GIORNI_MEMORIA + 1, 9)
  assert.ok(!saltatiDaRecuperare(s, tardi).some((x) => x.chiave.startsWith('2026-10-09')))
})

test('mai cominciata o libera: niente', () => {
  assert.deepEqual(saltatiDaRecuperare(scheda([]), il(20)), [])
  assert.deepEqual(saltatiDaRecuperare({ ...scheda([fatto('a', 5)]), libera: true }, il(20)), [])
  assert.deepEqual(saltatiDaRecuperare(null, il(20)), [])
})
