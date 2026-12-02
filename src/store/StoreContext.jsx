import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { conGiorno, normalizzaScheda, nuovaScheda, nuovoGiorno } from '../data/model'
import { normalizzaSchema } from '../lib/schema'
import { circuitoDaEmom } from '../lib/circuiti'
import { normalizzaDieta } from '../lib/dieta'
import { giornoDi, normalizzaGiornoDiario, normalizzaVoce } from '../lib/diario'
import { aggiungiCiboMio as conCiboInPiu } from '../lib/cibiMiei'
import { normalizzaPreferenze, preferenzeVuote } from '../lib/preferenzeCibo'
import { creaSessione, riepilogoSessione } from '../lib/session'
import { conRecord } from '../lib/recap'
import { storicoCarichi } from '../lib/carico'
import { avanzaSeFinita, riapriSeTolto, senzaSostituto } from '../lib/progression'
import { allineaAlCalendario, schedaAttivaOra } from '../lib/pianoScheda'
import { chiaviUtente } from '../lib/utenti'
import { riprovaMediaInSospeso } from '../lib/media'
import { chiaveAllenamento } from '../lib/fotoAllenamento'
import { useCorpo } from '../lib/corpoImmagini'
import { fermaComandi } from '../lib/allenamentoNativo'
import { sincronizzaPromemoria } from '../lib/promemoria'
import {
  alRitornoDellaRete,
  dopoLaCoda,
  leggiCollezione,
  leggiSingolo,
  leggiImpronta,
  gruppiCambiati,
  riprovaCoda,
  sincronizzaCollezione,
  sincronizzaSingolo,
} from '../lib/sync'

// ---------------------------------------------------------------------------
// Store dell'app: schede, diete, preferenze alimentari e allenamento in corso
// della persona che ha fatto il login.
//
// DOVE STANNO I DATI (dalla fase 2b): **su Supabase**, e in copia sul
// dispositivo. Il localStorage non è più il posto dove vivono i dati, è la
// copia che permette all'app di aprirsi subito e di funzionare senza rete —
// perché in palestra la rete spesso non c'è, e un'app ferma su "caricamento…"
// mentre uno ha il bilanciere in mano non serve a niente.
//
// Come si comporta, in ordine:
//   1. all'apertura mostra SUBITO quello che ha in locale (sincrono, come prima);
//   2. poi chiede al server e sostituisce: il server è la verità, tranne per
//      le modifiche fatte qui che non gli sono ancora arrivate;
//   3. ogni modifica va prima in locale (quindi non si perde mai) e poi su;
//   4. "su" vuol dire in coda: ne esce quando il server l'ha presa, e se non
//      ci riesce riparte quando torna la rete o alla prossima apertura.
// Il meccanismo vero sta in lib/sync — qui c'è solo il collegamento con React.
//
// ⚠️ L'ISTANTANEA (`istantanea*`) NON È UN'OTTIMIZZAZIONE, È CIÒ CHE EVITA UN
// GIRO INFINITO. L'effetto che salva scatta a ogni cambiamento di stato, e i
// dati arrivati dal server SONO un cambiamento di stato: senza il confronto con
// l'ultima istantanea sincronizzata, ogni caricamento rispedirebbe al server
// esattamente quello che ne era appena arrivato.
// ---------------------------------------------------------------------------

// Un gruppo che al ritorno non serve rileggere (vedi `ultimaImpronta`).
const SALTA = Symbol('salta')

// Il dispositivo. Non decide più niente: conserva l'ultima copia vista.
// Le schede con `id` come sola attiva (null = nessuna). Si toccano solo
// quelle che cambiano: ogni scheda toccata si risincronizza col server.
function conAttiva(schede, id) {
  return schede.map((s) => (s.libera || !!s.attiva === (s.id === id) ? s : { ...s, attiva: s.id === id }))
}

function carica(keys) {
  try {
    const raw = localStorage.getItem(keys.schede)
    if (raw) return JSON.parse(raw).map(normalizzaScheda)
  } catch (e) {
    console.warn('Lettura schede fallita', e)
  }
  return []
}

// id -> JSON del documento com'era l'ultima volta che è stato mandato su.
function istantaneaDi(documenti) {
  return new Map(documenti.map((d) => [d.id, JSON.stringify(d)]))
}

// ⚠️ GLI ALLENAMENTI SVOLTI VIAGGIANO DA SOLI (supabase/migrations, tabella
// `allenamenti`). Qui dentro, e nel resto dell'app, restano dove sono sempre
// stati — `scheda.completamenti` — ma sul server la scheda va SENZA, e ogni
// completamento è una riga sua. Così un allenamento finito manda una riga, non
// la scheda con tutta la sua storia, e il feed non deve più srotolare il json
// delle schede di tutti.
// La riga si chiama come la chiave dell'allenamento (lib/fotoAllenamento,
// `chiaveAllenamento`): il suo `id`, che non cambia nemmeno correggendo la
// data (106ª). Senza id — una copia locale di prima — vale la chiave vecchia,
// e il database la gira sulla riga giusta (`chiave_vecchia`).
function senzaStoria(schede) {
  return schede.map(({ completamenti: _c, ...s }) => s)
}

function allenamentiDi(schede) {
  return schede.flatMap((s) =>
    (s.completamenti || []).map((c) => ({ ...c, id: chiaveAllenamento({ ...c, schedaId: s.id }), schedaId: s.id })),
  )
}

const colonneAllenamento = (c) => ({
  scheda_id: c.schedaId,
  data: c.data,
  visibilita: c.visibilita || 'nascosta',
  da_salvare: !!c.daSalvare,
})

// Le righe di `allenamenti` rimesse nelle loro schede, in ordine di data
// com'erano nel json (dove si aggiungevano in fondo, a fine allenamento).
function conStoria(schede, allenamenti) {
  const perScheda = new Map()
  for (const c of allenamenti) {
    if (!perScheda.has(c.schedaId)) perScheda.set(c.schedaId, [])
    perScheda.get(c.schedaId).push(c)
  }
  return schede.map((s) => ({
    ...s,
    completamenti: (perScheda.get(s.id) || []).sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)),
  }))
}

function salva(keys, schede) {
  try {
    localStorage.setItem(keys.schede, JSON.stringify(schede))
    localStorage.setItem(keys.seed, '1')
  } catch (e) {
    // ⚠️ Qui ci si finisce davvero: localStorage ha ~5MB e le schede di anni di
    // allenamenti ci arrivano. Non è grave come una volta — la copia che conta
    // è sul server — ma va detto, se no si perde solo il funzionamento offline
    // senza che nessuno se ne accorga.
    console.warn('Copia locale delle schede non salvata (spazio esaurito?)', e)
  }
}

function caricaDiete(keys) {
  try {
    const raw = localStorage.getItem(keys.diete)
    if (raw) return JSON.parse(raw).map(normalizzaDieta)
  } catch (e) {
    console.warn('Lettura diete fallita', e)
  }
  return []
}

function salvaDiete(keys, diete) {
  try {
    localStorage.setItem(keys.diete, JSON.stringify(diete))
  } catch (e) {
    console.warn('Salvataggio diete fallito', e)
  }
}

// Il diario alimentare: una riga per GIORNO (`id` = la data), come le diete
// sono una riga per dieta. ⚠️ Non si tiene un solo "oggi": il passato serve a
// guardarsi indietro, e soprattutto un giorno che finisce a mezzanotte mentre
// l'app è aperta non deve portarsi via quello prima.
function caricaDiario(keys) {
  try {
    const raw = localStorage.getItem(keys.diario)
    if (raw) return JSON.parse(raw).map(normalizzaGiornoDiario)
  } catch (e) {
    console.warn('Lettura diario alimentare fallita', e)
  }
  return []
}

function salvaDiario(keys, diario) {
  try {
    localStorage.setItem(keys.diario, JSON.stringify(diario))
  } catch (e) {
    console.warn('Salvataggio diario alimentare fallito', e)
  }
}

function caricaPreferenze(keys) {
  try {
    const raw = localStorage.getItem(keys.preferenze)
    if (raw) return normalizzaPreferenze(JSON.parse(raw))
  } catch (e) {
    console.warn('Lettura preferenze alimentari fallita', e)
  }
  return preferenzeVuote()
}

function salvaPreferenze(keys, preferenze) {
  try {
    localStorage.setItem(keys.preferenze, JSON.stringify(preferenze))
  } catch (e) {
    console.warn('Salvataggio preferenze alimentari fallito', e)
  }
}

function caricaSessione(keys) {
  try {
    const raw = localStorage.getItem(keys.sessione)
    return raw ? normalizzaSessione(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

// Un allenamento aperto con l'app di prima ha gli schemi di testo, e
// l'EMOM nel campo `emom`: si convertono qui, una volta (lib/schema, lib/circuiti).
function normalizzaSessione(s) {
  if (!s || !Array.isArray(s.esercizi)) return s
  return { ...s, esercizi: s.esercizi.map((e) => ({ ...circuitoDaEmom(e), schema: normalizzaSchema(e.schema) })) }
}

function salvaSessione(keys, sessione) {
  try {
    if (sessione) localStorage.setItem(keys.sessione, JSON.stringify(sessione))
    else localStorage.removeItem(keys.sessione)
  } catch {
    /* ignora */
  }
}

export const StoreContext = createContext(null)

// `modoPt`: si sta guardando l'app da PT (solo PT, o "Tutti e due" in modalità
// PT): le diete nuove sono da mandare. `soloPt`: l'account è SOLO PT, quindi
// ogni sua dieta, anche di prima della distinzione, è da mandare.
export function StoreProvider({ userId, palestraId = null, modoPt = false, soloPt = false, children }) {
  const keys = useMemo(() => chiaviUtente(userId), [userId])
  // Il proprio corpo (uomo o donna, dal sesso: App.jsx): ogni allenamento
  // finito se lo porta dietro, cosi' gli amici lo vedono con quello giusto.
  const corpo = useCorpo()
  const [schede, setSchede] = useState(() => carica(keys))
  const [diete, setDiete] = useState(() => caricaDiete(keys))
  const [diario, setDiario] = useState(() => caricaDiario(keys))
  const [preferenze, setPreferenze] = useState(() => caricaPreferenze(keys))
  const [sessione, setSessione] = useState(() => caricaSessione(keys))

  // 'caricamento' finché non si è sentito il server · 'sincronizzato' · 'locale'
  // (il server non risponde: si lavora lo stesso, e si manderà tutto dopo).
  const [statoCloud, setStatoCloud] = useState('caricamento')

  // ⚠️ Le istantanee PARTONO dalla copia locale, non vuote. La copia locale può
  // essere vecchia, e mandarla su cancellerebbe modifiche più recenti fatte
  // dall'altro dispositivo: partendo da lì, all'apertura non c'è niente di
  // diverso e non parte niente. Parte solo quello che si tocca DOPO l'apertura
  // — anche prima di aver sentito il server, perché è una cosa appena fatta.
  // Prima invece fino a quel momento non si mandava e non si accodava nulla: in
  // palestra, con la rete lenta, un "Termina" premuto in quella finestra
  // restava solo sul telefono, e alla risposta del server l'allenamento si
  // riapriva.
  const [allApertura] = useState(() => ({
    schede: istantaneaDi(senzaStoria(schede)),
    // ⚠️ Coi record già rifatti, come li manda l'invio (conRecord): se no,
    // all'apertura ogni allenamento coi record cambiati partirebbe DALLA COPIA
    // LOCALE — un id che il server non ha diventava un doppione (2026-10-27).
    allenamenti: istantaneaDi(conRecord(allenamentiDi(schede))),
    diete: istantaneaDi(diete),
    diario: istantaneaDi(diario),
    preferenze: JSON.stringify(preferenze),
    sessione: JSON.stringify(sessione ?? null),
  }))
  const istantaneaSchede = useRef(allApertura.schede)
  const istantaneaAllenamenti = useRef(allApertura.allenamenti)
  const istantaneaDiete = useRef(allApertura.diete)
  const istantaneaDiario = useRef(allApertura.diario)
  const ultimoInviato = useRef({ preferenze: allApertura.preferenze, sessione: allApertura.sessione })

  // ⚠️ Si rilegge anche ogni volta che l'app torna in primo piano, non solo
  // all'apertura. Un telefono o una scheda del browser lasciati aperti per
  // giorni tenevano la copia di allora, e alla prima modifica la rimandavano
  // intera: i giorni rinominati dall'altro dispositivo tornavano "Giorno A".
  // Al ritorno però si rilegge solo quello la cui impronta (lib/sync) è
  // cambiata dall'ultima lettura: se niente è cambiato, niente da scaricare.
  // L'impronta sta solo in memoria: all'apertura si legge tutto.
  const ultimaImpronta = useRef(null)
  const [rilettura, setRilettura] = useState(0)
  useEffect(() => {
    const torna = () => !document.hidden && setRilettura((n) => n + 1)
    document.addEventListener('visibilitychange', torna)
    return () => document.removeEventListener('visibilitychange', torna)
  }, [])

  // ---- 1. Il server ha l'ultima parola --------------------------------------
  // (tranne che su ciò che è ancora in coda: vedi leggiCollezione/leggiSingolo)
  // ⚠️ Non c'è bisogno di rimettere a zero `statoCloud` e le istantanee
  // all'inizio: App.jsx monta questo provider con `key={utenteCorrente.id}`,
  // quindi al cambio di persona il componente si rimonta da capo e ripartono
  // già dal loro valore iniziale. Rimetterli a mano qui sarebbe un `setState`
  // dentro un effetto, cioè un render in più a ogni avvio, per niente.
  useEffect(() => {
    if (!userId) return undefined
    let vivo = true
    ;(async () => {
      // Prima si smaltisce quello che era rimasto indietro, poi si legge (vedi
      // dopoLaCoda). Quello che resta in coda — la rete non c'è, o il server
      // ha detto di no — lo rimettono sopra le letture stesse: è più nuovo.
      // `SALTA` = il gruppo non è cambiato: resta com'è, non è una lettura fallita.
      const [impronta, s, a, d, dia, p, ss] = await dopoLaCoda(async () => {
        const impronta = await leggiImpronta()
        const cambiati = gruppiCambiati(ultimaImpronta.current, impronta)
        const se = (gruppo, leggi) => (cambiati.has(gruppo) ? leggi() : SALTA)
        return Promise.all([
          impronta,
          se('schede', () => leggiCollezione('schede', userId)),
          se('schede', () => leggiCollezione('allenamenti', userId)),
          se('diete', () => leggiCollezione('diete', userId)),
          se('diario', () => leggiCollezione('diario', userId)),
          se('preferenze', () => leggiSingolo('preferenze', userId)),
          se('sessione', () => leggiSingolo('sessione', userId)),
        ])
      })
      if (!vivo) return
      // Una lettura fallita: la prossima volta si rilegge tutto.
      const fallita = [s, a, d, dia].includes(null) || p === undefined || ss === undefined
      ultimaImpronta.current = fallita ? null : impronta

      // ⚠️ Se una lettura fallisce l'istantanea resta dov'è: dice già cosa è
      // stato mandato o messo in coda da quando l'app è aperta.
      // ⚠️ Schede e allenamenti insieme o niente: le schede senza la loro
      // storia sembrerebbero mai fatte. Il `completamenti` che una scheda ha
      // ancora nel json (salvata prima della tabella) non conta: la tabella
      // l'ha già ricopiato (il trigger della migrazione).
      const raggiunto = s !== null && a !== null && d !== null
      if (s && a && s !== SALTA) {
        const norm = conStoria(s, a).map(normalizzaScheda)
        // Le schede rimaste ferme a settimana finita (quando si avanzava col
        // tasto) vanno avanti ora; l'istantanea resta quella letta, cosi' il
        // passo arriva anche al server.
        // E la scheda attiva col calendario (lib/pianoScheda): passata la
        // settimana si va avanti anche con un allenamento saltato, e `partenza`
        // si scrive una volta. Solo lei: le altre ferme da mesi resterebbero
        // a fine scheda; ci pensa la prossima lettura quando diventa attiva.
        const avanti = norm.map(avanzaSeFinita)
        const attiva = schedaAttivaOra(avanti)
        setSchede(avanti.map((x) => (x === attiva ? allineaAlCalendario(x) : x)))
        istantaneaSchede.current = istantaneaDi(senzaStoria(norm))
        // ⚠️ Coi record rifatti, come all'apertura: il database riordina le
        // chiavi del json, e i record letti sembrerebbero diversi da quelli
        // rifatti. Ogni rilettura rimandava un allenamento (2026-11-04).
        istantaneaAllenamenti.current = istantaneaDi(conRecord(allenamentiDi(norm)))
      }
      if (d && d !== SALTA) {
        const norm = d.map(normalizzaDieta)
        setDiete(norm)
        istantaneaDiete.current = istantaneaDi(norm)
      }
      // ⚠️ `diario` NON entra in `raggiunto`: la sua tabella è arrivata dopo,
      // e finché qualcuno non rilancia schema.sql il server risponde "non
      // esiste". Contarla vorrebbe dire dichiarare l'app scollegata a chi ha
      // tutto il resto sincronizzato.
      if (dia && dia !== SALTA) {
        const norm = dia.map(normalizzaGiornoDiario)
        setDiario(norm)
        istantaneaDiario.current = istantaneaDi(norm)
      }
      if (p !== undefined && p !== SALTA) {
        const norm = normalizzaPreferenze(p || {})
        setPreferenze(norm)
        ultimoInviato.current.preferenze = JSON.stringify(norm)
      }
      if (ss !== undefined && ss !== SALTA) {
        // ⚠️ L'istantanea è quella normalizzata: con quella grezza, la sola
        // conversione dello schema sembrerebbe una modifica da rimandare.
        const norm = normalizzaSessione(ss)
        setSessione(norm)
        ultimoInviato.current.sessione = JSON.stringify(norm ?? null)
      }

      // Le istantanee ora dicono cosa il server ha già: il salvataggio che
      // scatta per questi dati appena arrivati non rispedisce niente.
      setStatoCloud(raggiunto ? 'sincronizzato' : 'locale')
    })()

    return () => {
      vivo = false
    }
  }, [userId, keys, rilettura])

  // ---- 2. Quando torna la rete, riparte la coda ------------------------------
  useEffect(
    () =>
      alRitornoDellaRete(async () => {
        const rimaste = await riprovaCoda()
        // Anche le foto e i video che non erano partiti: il file ce l'ha il
        // telefono, quello che mancava era il viaggio.
        const mediaRimasti = await riprovaMediaInSospeso().catch(() => 0)
        setStatoCloud(rimaste || mediaRimasti ? 'locale' : 'sincronizzato')
      }),
    [],
  )

  // ---- 3. Ogni modifica: prima in locale, poi sul server ---------------------
  // Il locale si scrive SEMPRE e subito (è ciò che rende l'app utilizzabile
  // senza rete); verso il server va solo ciò che è davvero cambiato rispetto
  // all'istantanea, e passa dalla coda (lib/sync), da cui esce solo quando il
  // server l'ha preso.
  useEffect(() => {
    salva(keys, schede)
    if (!userId) return
    let vivo = true
    // ⚠️ Prima le schede: un allenamento di una scheda nuova ha bisogno che la
    // scheda ci sia già (FK). Si accodano in quest'ordine, e partono così.
    sincronizzaCollezione('schede', userId, senzaStoria(schede), istantaneaSchede.current, (s) => ({
      visibilita: s.visibilita || 'nascosta',
      libera: !!s.libera,
    })).then((nuova) => {
      if (!vivo) return
      istantaneaSchede.current = nuova
    })
    // I record si rifanno qui, da tutta la storia (lib/recap, conRecord):
    // l'istantanea letta all'apertura ha quelli scritti, e chi è cambiato riparte.
    sincronizzaCollezione(
      'allenamenti',
      userId,
      conRecord(allenamentiDi(schede)),
      istantaneaAllenamenti.current,
      colonneAllenamento,
    ).then((nuova) => {
      if (!vivo) return
      istantaneaAllenamenti.current = nuova
    })
    return () => {
      vivo = false
    }
  }, [keys, schede, userId])

  useEffect(() => {
    salvaDiete(keys, diete)
    if (!userId) return
    let vivo = true
    sincronizzaCollezione('diete', userId, diete, istantaneaDiete.current).then((nuova) => {
      if (!vivo) return
      istantaneaDiete.current = nuova
    })
    return () => {
      vivo = false
    }
  }, [keys, diete, userId])

  useEffect(() => {
    salvaDiario(keys, diario)
    if (!userId) return
    let vivo = true
    sincronizzaCollezione('diario', userId, diario, istantaneaDiario.current).then((nuova) => {
      if (!vivo) return
      istantaneaDiario.current = nuova
    })
    return () => {
      vivo = false
    }
  }, [keys, diario, userId])

  useEffect(() => {
    salvaPreferenze(keys, preferenze)
    if (!userId) return
    const json = JSON.stringify(preferenze)
    if (json === ultimoInviato.current.preferenze) return
    ultimoInviato.current.preferenze = json
    sincronizzaSingolo('preferenze', userId, preferenze)
  }, [keys, preferenze, userId])

  useEffect(() => {
    salvaSessione(keys, sessione)
    if (!userId) return
    const json = JSON.stringify(sessione ?? null)
    if (json === ultimoInviato.current.sessione) return
    ultimoInviato.current.sessione = json
    sincronizzaSingolo('sessione', userId, sessione)
  }, [keys, sessione, userId])

  const getScheda = useCallback((id) => schede.find((s) => s.id === id) || null, [schede])

  // ⚠️ Una scheda nuova (scritta, importata) diventa quella
  // ATTIVA, come le diete: la si aggiunge per seguirla. Quella ricevuta da un
  // amico no (`attiva: false`): la si tiene per guardarla, e la si rende
  // attiva dalla sua pagina se la si vuole seguire.
  const aggiungiScheda = useCallback((scheda, { attiva = true } = {}) => {
    const s = normalizzaScheda(scheda.libera ? scheda : { ...scheda, attiva })
    setSchede((prev) => [...(s.attiva ? conAttiva(prev, null) : prev), s])
    return s
  }, [])

  // La scheda attiva è una sola: accenderne una spegne le altre.
  const rendiAttiva = useCallback((id) => setSchede((prev) => conAttiva(prev, id)), [])

  const aggiornaScheda = useCallback((scheda) => {
    const s = normalizzaScheda(scheda)
    setSchede((prev) => prev.map((x) => (x.id === s.id ? s : x)))
    return s
  }, [])

  const eliminaScheda = useCallback((id) => {
    setSchede((prev) => prev.filter((s) => s.id !== id))
  }, [])

  // ---- Diete ----
  const getDieta = useCallback((id) => diete.find((d) => d.id === id) || null, [diete])

  // Due elenchi che non si mischiano: le diete che seguo (`diete`, l'unico che
  // vedono "Oggi", lo storico, il recap) e quelle che da PT preparo per i miei
  // atleti (`dieteDaMandare`, senza "attiva"). Come le schede di lavoro, ma
  // nella stessa collezione: le distingue `daMandare` dentro la dieta.
  const [mie, dieteDaMandare] = useMemo(() => {
    const daMandare = (d) => soloPt || d.daMandare === true
    return [diete.filter((d) => !daMandare(d)), diete.filter(daMandare)]
  }, [diete, soloPt])

  // ⚠️ Una dieta appena creata diventa quella attiva (dietaDiOggi): chi ne fa
  // una nuova, da un PDF o dai suoi macro, lo fa per seguirla. Se il suo
  // periodo comincia più avanti vale da quel giorno. Tornare a un'altra si fa
  // dall'elenco delle diete.
  // Fatta da PT è da mandare: non si segue, quindi non diventa attiva.
  const aggiungiDieta = useCallback(
    (dieta) => {
      const d = normalizzaDieta(dieta)
      if (modoPt) d.daMandare = true
      else if (!d.attivataIl) d.attivataIl = new Date().toISOString()
      setDiete((prev) => [...prev, d])
      return d
    },
    [modoPt],
  )

  const aggiornaDieta = useCallback((dieta) => {
    const d = normalizzaDieta(dieta)
    setDiete((prev) => prev.map((x) => (x.id === d.id ? d : x)))
    return d
  }, [])

  const eliminaDieta = useCallback((id) => {
    setDiete((prev) => prev.filter((d) => d.id !== id))
  }, [])

  // ---- Preferenze alimentari ----
  // Valgono per tutte le diete del profilo: si aggiornano in un posto solo e
  // ogni piano le rispetta (lib/alimenti fa il lavoro sui pasti).
  // Un alimento che il catalogo non aveva — trovato online, letto da un codice
  // a barre o scritto a mano — entra fra "i miei cibi" e da lì in poi si
  // riconosce da solo, senza rete. ⚠️ Stanno dentro le preferenze e non in una
  // collezione loro: il perché è in testa a lib/cibiMiei.
  // ⚠️ Se non c'è niente da cambiare, `conCiboInPiu` ritorna la lista di
  // prima: il confronto per identità evita di riscrivere (e risincronizzare)
  // le preferenze a ogni voce di diario registrata.
  const ricordaCibo = useCallback((cibo) => {
    setPreferenze((prev) => {
      const cibi = conCiboInPiu(prev.cibi, cibo)
      if (cibi === prev.cibi) return prev
      return normalizzaPreferenze({ ...prev, cibi, aggiornateIl: new Date().toISOString() })
    })
  }, [])

  const aggiornaPreferenze = useCallback((patch) => {
    setPreferenze((prev) =>
      normalizzaPreferenze({
        ...prev,
        ...(typeof patch === 'function' ? patch(prev) : patch),
        aggiornateIl: new Date().toISOString(),
      }),
    )
  }, [])

  // Aggiorna "per sempre" lo schema di un esercizio, per la settimana indicata
  // (se varia per settimana) oppure lo schema base.
  const aggiornaSchemaEsercizio = useCallback((schedaId, giornoId, esercizioId, settimana, schema) => {
    setSchede((prev) =>
      prev.map((s) =>
        s.id !== schedaId
          ? s
          : conGiorno(s, giornoId, (g) => ({
              esercizi: g.esercizi.map((e) => {
                if (e.id !== esercizioId) return e
                if (e.variaPerSettimana) {
                  return {
                    ...e,
                    settimane: e.settimane.map((sc, i) => (i === settimana - 1 ? { ...sc, ...schema } : sc)),
                  }
                }
                return { ...e, schemaBase: { ...e.schemaBase, ...schema } }
              }),
            })),
      ),
    )
  }, [])

  // Aggiorna (merge) i campi di un esercizio dentro una scheda. Usato per
  // commenti/media aggiunti durante l'allenamento (che non passano dall'editor).
  const aggiornaEsercizio = useCallback((schedaId, giornoId, esercizioId, patch) => {
    setSchede((prev) =>
      prev.map((s) =>
        s.id !== schedaId
          ? s
          : conGiorno(s, giornoId, (g) => ({
              esercizi: g.esercizi.map((e) => (e.id !== esercizioId ? e : { ...e, ...patch })),
            })),
      ),
    )
  }, [])

  // ---- Sessione di allenamento ----
  const iniziaSessione = useCallback((scheda, giorno, settimana, opts) => {
    const s = creaSessione(scheda, giorno, settimana, { ...opts, carichi: storicoCarichi(schede) })
    setSessione(s)
    return s
  }, [schede])

  // Avvia un allenamento "libero" (generato dal consiglio, non legato a una
  // scheda del PT). Lo appoggia a una scheda-contenitore nascosta `libera:true`
  // così il completamento finisce regolarmente in calendario/storico e alimenta
  // i futuri consigli. Ogni allenamento è un nuovo giorno (id unico) per non
  // sovrascrivere lo storico precedente.
  // `salvato`: tenuto fra gli allenamenti da rifare (Nuovo allenamento,
  // "Salvalo"). Chi non sceglie non tiene: la domanda si fa nel riepilogo, a
  // fine allenamento, quando si sa se valeva la pena rifarlo.
  // Con `avvia: false` (salvaAllenamentoLibero) si tiene e basta.
  const giornoLibero = useCallback(
    (giornoData, { avvia = true } = {}) => {
      const giorno = nuovoGiorno({
        tipo: 'workout',
        nome: giornoData.nome || 'Allenamento consigliato',
        esercizi: giornoData.esercizi || [],
        riscaldamento: giornoData.riscaldamento || '',
        stretching: giornoData.stretching || '',
        salvato: !!giornoData.salvato,
      })
      const esistente = schede.find((s) => s.libera)
      const scheda = esistente
        ? { ...esistente, giorni: [...esistente.giorni, giorno] }
        : normalizzaScheda(
            nuovaScheda({
              nome: 'Allenamenti consigliati',
              libera: true,
              numeroSettimane: 1,
              giorni: [giorno],
            }),
          )
      setSchede((prev) =>
        esistente ? prev.map((s) => (s.id === scheda.id ? scheda : s)) : [...prev, scheda],
      )
      if (!avvia) return null
      const s = creaSessione(scheda, giorno, 1, { carichi: storicoCarichi(schede) })
      setSessione(s)
      return s
    },
    [schede],
  )
  const iniziaAllenamentoLibero = useCallback((giornoData) => giornoLibero(giornoData), [giornoLibero])
  const salvaAllenamentoLibero = useCallback(
    (giornoData) => giornoLibero({ ...giornoData, salvato: true }, { avvia: false }),
    [giornoLibero],
  )

  // Tenere o no un allenamento libero: la scelta del riepilogo. `salvato:true`
  // lo fa comparire in "Schede e allenamenti" come cosa da poter rifare; false
  // lo lascia dov'è — in calendario e nello storico — senza allungare un elenco
  // che deve restare leggibile. ⚠️ Non cancella niente in nessuno dei due casi.
  // Cancellare un allenamento gia' svolto. Si identifica con la sua `data`
  // (l'istante esatto in cui e' finito): e' unica, e soprattutto e' l'unica
  // cosa che hanno in mano tutti e tre i posti da cui si cancella — il
  // riepilogo, il calendario e lo storico, che legge dal server e non sa in
  // quale scheda stia la riga.
  // ⚠️ `schedaId` restringe la ricerca quando si sa dove guardare, ma non e'
  // obbligatorio: i completamenti piu' vecchi non ce l'hanno.
  // ⚠️ Sparisce per davvero e non si torna indietro. La conferma la chiede chi
  // preme il tasto: qui si esegue e basta.
  const eliminaCompletamento = useCallback((data, schedaId = null) => {
    if (!data) return
    setSchede((prev) => {
      let id = null
      const dopo = prev.map((s) => {
        if (schedaId && s.id !== schedaId) return s
        const tolto = (s.completamenti || []).find((c) => c.data === data)
        if (!tolto) return s
        id = tolto.id || null
        const resto = { ...s, completamenti: s.completamenti.filter((c) => c.data !== data) }
        return riapriSeTolto(resto, tolto.settimana)
      })
      // Un allenamento libero messo al posto di un giorno: tolto lui, il giorno
      // torna da fare (lib/progression, sostituiti).
      return id ? dopo.map((s) => senzaSostituto(s, id)) : dopo
    })
  }, [])

  // Un allenamento libero (id `allenamento`) al posto di un giorno della scheda
  // (`voce` = { schedaId, giornoId, settimana, data }), o di nessuno (`voce`
  // null: era in più). Quello scelto prima si toglie ovunque.
  const alPostoDi = useCallback((allenamento, voce) => {
    if (!allenamento) return
    setSchede((prev) =>
      prev.map((s) => {
        const pulita = senzaSostituto(s, allenamento)
        if (!voce || s.id !== voce.schedaId) return pulita
        const { schedaId: _s, ...dove } = voce
        return avanzaSeFinita({ ...pulita, sostituiti: [...(pulita.sostituiti || []), { allenamento, ...dove }] })
      }),
    )
  }, [])

  const salvaAllenamento = useCallback((schedaId, giornoId, salvato) => {
    setSchede((prev) =>
      prev.map((s) =>
        s.id !== schedaId
          ? s
          : { ...s, giorni: s.giorni.map((g) => (g.id === giornoId ? { ...g, salvato } : g)) },
      ),
    )
  }, [])

  // Ritocca un giorno: il nome di un allenamento libero rinominato nel
  // riepilogo, o un esercizio aggiunto durante l'allenamento. `patch` può essere
  // un oggetto o una funzione (giorno) => campi, quando serve il giorno com'è
  // ADESSO (es. per inserire un esercizio dopo un altro).
  // ⚠️ Funzionale come aggiornaCompletamento: si chiamano insieme, e con
  // `aggiornaScheda(schedaVecchia)` la seconda cancellerebbe la prima.
  const aggiornaGiorno = useCallback((schedaId, giornoId, patch) => {
    setSchede((prev) =>
      prev.map((s) =>
        s.id !== schedaId ? s : conGiorno(s, giornoId, (g) => (typeof patch === 'function' ? patch(g) : patch)),
      ),
    )
  }, [])

  // ---- Diario alimentare ----
  // ⚠️ Tutte funzionali e tutte per DATA: chi scrive cosa ha mangiato può
  // avere l'app aperta da stamattina, e il giorno a cui appartiene la voce lo
  // decide chi chiama (di norma oggi), non lo stato del componente.

  /** Il giorno chiesto, sempre valido: se non c'è, uno vuoto. */
  const giornoDiario = useCallback((data) => giornoDi(diario, data), [diario])

  /** Aggiunge una o più voci al giorno, creandolo se è il primo boccone. */
  const aggiungiVociDiario = useCallback((data, voci) => {
    const nuove = (Array.isArray(voci) ? voci : [voci]).filter(Boolean).map(normalizzaVoce)
    if (nuove.length === 0) return
    setDiario((prev) => {
      const esiste = prev.some((g) => g.data === data)
      const giorno = esiste
        ? prev.find((g) => g.data === data)
        : normalizzaGiornoDiario({ id: data, data, voci: [] })
      const aggiornato = {
        ...giorno,
        voci: [...giorno.voci, ...nuove],
        aggiornatoIl: new Date().toISOString(),
      }
      return esiste ? prev.map((g) => (g.data === data ? aggiornato : g)) : [...prev, aggiornato]
    })
  }, [])

  const eliminaVoceDiario = useCallback((data, voceId) => {
    setDiario((prev) =>
      prev.map((g) =>
        g.data !== data
          ? g
          : { ...g, voci: g.voci.filter((v) => v.id !== voceId), aggiornatoIl: new Date().toISOString() },
      ),
    )
  }, [])

  /** Corregge una voce (quantità o valori): stesso id, stesso posto nel giorno. */
  const aggiornaVoceDiario = useCallback((data, voce) => {
    const nuova = normalizzaVoce(voce)
    setDiario((prev) =>
      prev.map((g) =>
        g.data !== data
          ? g
          : { ...g, voci: g.voci.map((v) => (v.id === nuova.id ? nuova : v)), aggiornatoIl: new Date().toISOString() },
      ),
    )
  }, [])

  /**
   * Cambia i campi del giorno che non sono voci: i bicchieri d'acqua
   * (`acqua`) e se il PT lo può vedere (`privato`). Crea il giorno se non
   * c'è: si può bere prima di mangiare.
   */
  const aggiornaGiornoDiario = useCallback((data, campi) => {
    setDiario((prev) => {
      const esiste = prev.some((g) => g.data === data)
      const giorno = esiste ? prev.find((g) => g.data === data) : normalizzaGiornoDiario({ id: data, data, voci: [] })
      const aggiornato = { ...giorno, ...campi, aggiornatoIl: new Date().toISOString() }
      return esiste ? prev.map((g) => (g.data === data ? aggiornato : g)) : [...prev, aggiornato]
    })
  }, [])

  /** Disfa un "l'ho mangiato": via tutte le voci nate da quel pasto del piano. */
  const togliPastoDiario = useCallback((data, pastoId) => {
    if (!pastoId) return
    setDiario((prev) =>
      prev.map((g) =>
        g.data !== data
          ? g
          : {
              ...g,
              voci: g.voci.filter((v) => v.pastoId !== pastoId),
              aggiornatoIl: new Date().toISOString(),
            },
      ),
    )
  }, [])

  // Finita la sessione se ne va la sua notifica; i promemoria seguono il programma.
  // ⚠️ Solo al PASSAGGIO da "c'è" a "non c'è", mai all'avvio: la notifica può
  // avere tocchi da applicare (lib/allenamentoNativo) e fermarla li butterebbe.
  const conSessione = !!sessione
  const avevaSessione = useRef(conSessione)
  useEffect(() => {
    if (avevaSessione.current && !conSessione) fermaComandi()
    avevaSessione.current = conSessione
  }, [conSessione])
  useEffect(() => {
    sincronizzaPromemoria(schede, conSessione ? {} : null)
  }, [schede, conSessione])

  const aggiornaSessione = useCallback((next) => {
    setSessione((prev) => (typeof next === 'function' ? next(prev) : next))
  }, [])

  // ⚠️ Un allenamento libero annullato (o chiuso vuoto) lascerebbe nella
  // scheda-contenitore il suo giorno, nato all'avvio (giornoLibero): mai
  // fatto, mai salvato, invisibile, ma sincronizzato per sempre. Si toglie,
  // se nessuno lo usa: né salvato, né un allenamento fatto, né messo in un giorno.
  const annullaSessione = useCallback(() => {
    const sess = sessione
    setSessione(null)
    if (!sess) return
    setSchede((prev) => {
      const s = prev.find((x) => x.id === sess.schedaId)
      const g = s?.libera && s.giorni.find((x) => x.id === sess.giornoId)
      if (!g || g.salvato || (s.completamenti || []).some((c) => c.giornoId === g.id)) return prev
      if (prev.some((x) => Object.values(x.programma || {}).some((m) => m?.giornoId === g.id))) return prev
      return prev.map((x) => (x.id === s.id ? { ...x, giorni: x.giorni.filter((y) => y.id !== g.id) } : x))
    })
  }, [sessione])

  // Termina la sessione: salva il riepilogo come completamento della scheda e
  // ritorna il riepilogo per la schermata finale.
  // Ritocca un allenamento già completato (es. il commento scritto nel recap
  // di fine allenamento). Il completamento è identificato da scheda + data.
  const aggiornaCompletamento = useCallback((schedaId, data, patch) => {
    setSchede((prev) =>
      prev.map((s) =>
        s.id !== schedaId
          ? s
          : {
              ...s,
              completamenti: (s.completamenti || []).map((c) =>
                c.data === data ? { ...c, ...patch } : c,
              ),
            },
      ),
    )
  }, [])

  const terminaSessione = useCallback(() => {
    if (!sessione) return null
    // La palestra dove ci si è allenati: di base la propria (dal profilo,
    // App.jsx). Dal riepilogo si cambia o si toglie (components/Riepilogo).
    const riep = {
      ...riepilogoSessione(sessione, new Date().toISOString()),
      corpo,
      ...(palestraId ? { palestraId } : {}),
    }
    // ⚠️ Si toglie solo il "fatto" segnato a mano (senza esercizi) dello stesso
    // giorno: un allenamento vero gia' svolto resta. Prima si toglievano tutti,
    // e "Ripeti allenamento" chiuso a meta' sostituiva la volta completa.
    // Il "riprendi" dal riepilogo non ne ha bisogno: cancella da se' per data.
    setSchede((prev) =>
      prev.map((s) => {
        if (s.id !== sessione.schedaId) return s
        const completamenti = s.completamenti.filter(
          (c) =>
            !(c.settimana === riep.settimana && c.giornoId === riep.giornoId && !c.esercizi?.length),
        )
        return avanzaSeFinita({ ...s, completamenti: [...completamenti, riep] })
      }),
    )
    setSessione(null)
    return riep
  }, [sessione, corpo, palestraId])

  const value = useMemo(
    () => ({
      statoCloud,
      schede,
      getScheda,
      aggiungiScheda,
      aggiornaScheda,
      eliminaScheda,
      rendiAttiva,
      aggiornaSchemaEsercizio,
      aggiornaEsercizio,
      diete: mie,
      dieteDaMandare,
      getDieta,
      aggiungiDieta,
      aggiornaDieta,
      eliminaDieta,
      preferenze,
      aggiornaPreferenze,
      ricordaCibo,
      diario,
      giornoDiario,
      aggiungiVociDiario,
      eliminaVoceDiario,
      aggiornaVoceDiario,
      aggiornaGiornoDiario,
      togliPastoDiario,
      aggiornaCompletamento,
      eliminaCompletamento,
      alPostoDi,
      sessione,
      iniziaSessione,
      iniziaAllenamentoLibero,
      salvaAllenamentoLibero,
      salvaAllenamento,
      aggiornaGiorno,
      aggiornaSessione,
      annullaSessione,
      terminaSessione,
    }),
    [
      statoCloud,
      schede,
      getScheda,
      aggiungiScheda,
      aggiornaScheda,
      eliminaScheda,
      rendiAttiva,
      aggiornaSchemaEsercizio,
      aggiornaEsercizio,
      mie,
      dieteDaMandare,
      getDieta,
      aggiungiDieta,
      aggiornaDieta,
      eliminaDieta,
      preferenze,
      aggiornaPreferenze,
      ricordaCibo,
      diario,
      giornoDiario,
      aggiungiVociDiario,
      eliminaVoceDiario,
      aggiornaVoceDiario,
      aggiornaGiornoDiario,
      togliPastoDiario,
      aggiornaCompletamento,
      eliminaCompletamento,
      alPostoDi,
      sessione,
      iniziaSessione,
      iniziaAllenamentoLibero,
      salvaAllenamentoLibero,
      salvaAllenamento,
      aggiornaGiorno,
      aggiornaSessione,
      annullaSessione,
      terminaSessione,
    ],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore deve stare dentro <StoreProvider>')
  return ctx
}
