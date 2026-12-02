import { gruppoDi } from '../lib/muscoli'
import { IconCheck, IconDumbbell } from './icons'

/** I gruppi muscolari di un giorno, dal più lavorato (un esercizio conta 1). */
export function gruppiDelGiorno(g) {
  const conta = new Map()
  for (const e of g.esercizi) {
    const gr = gruppoDi(e.gruppo)
    if (gr) conta.set(gr.id, { gr, n: (conta.get(gr.id)?.n || 0) + 1 })
  }
  return [...conta.values()].sort((a, b) => b.n - a.n)
}

// Il riquadro di un giorno della scheda: un manubrio del colore del gruppo più
// lavorato quel giorno. Lo stesso nella Scheda e negli allenamenti da recuperare.
export default function IconaGiorno({ giorno, gruppi = gruppiDelGiorno(giorno), fatto, corrente }) {
  const gr = gruppi[0]?.gr
  return (
    <div
      className={'day-dot' + (fatto ? ' done' : corrente ? ' current' : '') + (gr ? ' tinto' : '')}
      style={gr ? { '--g': gr.colore } : undefined}
    >
      {fatto ? <IconCheck width={18} height={18} /> : <IconDumbbell width={18} height={18} />}
    </div>
  )
}
