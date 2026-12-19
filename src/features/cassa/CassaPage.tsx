import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Card, Button } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { insertTolerant, isMissingTable, isAuthMismatch } from '@/lib/resilientDb';
import {
  aggiornaLocale, aggiungiLocale, isLocale, leggiLocali, perSupabase, rimuoviLocale, svuotaLocali,
} from '@/lib/cassaLocale';
import { useAuthStore } from '@/stores/authStore';
import { useHistoryState } from '@/lib/useHistoryState';
import { VoiceButton } from '@/components/VoiceInput';
import { IncassiOfficina, dataIncasso, incassato as incassatoAuto, totaleIncassatoVisualizzato, restoDaIncassare, usePagamentoEditor, PagamentoEditFields, useAccontoEditor, AccontoEditFields, inPeriodo, PERIODI, type Periodo } from './IncassiOfficina';
import { FornitoriRicambi } from './FornitoriRicambi';
import { DateField } from '@/components/DateField';
import { dayKey } from '@/lib/format';
import { SEGNO, TIPI_CON_SPESE_LAVORAZIONE, incassoMovimento, spesaMovimento, spesaRicambi } from './movimentiTotali';
import type { Movimento, MovimentoTipo, MetodoPagamento, Utente, Appuntamento } from '@/types/database';

import { controlla } from '@/lib/erroriSalvataggio';
type CassaTab = 'tutti' | 'incasso_extra' | 'da_incassare' | 'consegna_auto' | 'spesa_officina' | 'spesa_titolare' | 'spesa_affitto' | 'spesa_autoricambi' | 'spesa_monti' | 'dipendenti' | 'spesa_revisione_gianni' | 'spesa_centraline_daniele';

interface TipoConfig {
  id: MovimentoTipo;
  label: string;
  short: string;
  icon: string;
  color: string;
  bg: string;
  sign: 1 | -1; // 1=incasso 0.-1=spesa
}

// "Anticipo dipendente", "Costo lavorazione" e "Spese per la lavorazione"
// restano qui (servono a findTipo per calcolare segno, icona e colore delle
// righe storiche gia' salvate con questi tipi) ma sono esclusi dal
// selettore di creazione (vedi TIPI_SELEZIONABILI): "spese lavorazione" e'
// diventato un campo dentro Revisione (Gianni) e Centraline (Daniele),
// non piu' un tipo di movimento a se stante.
const TIPI: TipoConfig[] = [
  { id: 'incasso_extra', label: 'Incasso extra', short: 'Incasso', icon: '💵', color: 'text-emerald-700', bg: 'bg-emerald-100', sign: SEGNO.incasso_extra },
  { id: 'spesa_officina', label: 'Spesa officina', short: 'Spesa officina', icon: '🧾', color: 'text-red-700', bg: 'bg-red-100', sign: SEGNO.spesa_officina },
  { id: 'spesa_titolare', label: 'Spesa titolare', short: 'Spesa titolare', icon: '👔', color: 'text-purple-700', bg: 'bg-purple-100', sign: SEGNO.spesa_titolare },
  { id: 'spesa_affitto', label: 'Spesa affitto', short: 'Spesa affitto', icon: '🏠', color: 'text-pink-700', bg: 'bg-pink-100', sign: SEGNO.spesa_affitto },
  { id: 'spesa_autoricambi', label: 'Autoricambi', short: 'Autoricambi', icon: '🏭', color: 'text-teal-700', bg: 'bg-teal-100', sign: SEGNO.spesa_autoricambi },
  { id: 'spesa_monti', label: 'Autodemolizioni Monti', short: 'Monti', icon: '🚙', color: 'text-lime-700', bg: 'bg-lime-100', sign: SEGNO.spesa_monti },
  { id: 'anticipo_dipendente', label: 'Anticipo dipendente', short: 'Anticipo', icon: '💶', color: 'text-amber-700', bg: 'bg-amber-100', sign: SEGNO.anticipo_dipendente },
  { id: 'spesa_dipendente', label: 'Spesa dipendente', short: 'Spesa dip.', icon: '👷', color: 'text-blue-700', bg: 'bg-blue-100', sign: SEGNO.spesa_dipendente },
  { id: 'spesa_revisione_gianni', label: 'Revisione (Gianni)', short: 'Revisione Gianni', icon: '🔧', color: 'text-orange-700', bg: 'bg-orange-100', sign: SEGNO.spesa_revisione_gianni },
  { id: 'spesa_centraline_daniele', label: 'Centraline (Daniele)', short: 'Centraline Daniele', icon: '💻', color: 'text-cyan-700', bg: 'bg-cyan-100', sign: SEGNO.spesa_centraline_daniele },
  { id: 'costo_lavorazione', label: 'Costo lavorazione', short: 'Costo lavorazione', icon: '🛠️', color: 'text-indigo-700', bg: 'bg-indigo-100', sign: SEGNO.costo_lavorazione },
  { id: 'spesa_lavorazione', label: 'Spese per la lavorazione', short: 'Spese lavorazione', icon: '📦', color: 'text-rose-700', bg: 'bg-rose-100', sign: SEGNO.spesa_lavorazione },
];

const TIPI_NON_SELEZIONABILI: MovimentoTipo[] = ['anticipo_dipendente', 'costo_lavorazione', 'spesa_lavorazione'];
const TIPI_SELEZIONABILI = TIPI.filter((t) => !TIPI_NON_SELEZIONABILI.includes(t.id));

const METODI: { id: MetodoPagamento; label: string; icon: string }[] = [
  { id: 'contanti', label: 'Contanti', icon: '💵' },
  { id: 'carta', label: 'Carta', icon: '💳' },
  { id: 'bonifico', label: 'Bonifico', icon: '🏦' },
  { id: 'paypal', label: 'PayPal', icon: '🅿️' },
  { id: 'assegno', label: 'Assegno', icon: '📝' },
  { id: 'altro', label: 'Altro', icon: '❓' },
];

const findTipo = (id: MovimentoTipo): TipoConfig =>
  TIPI.find((t) => t.id === id) || TIPI[0];

const fmtEuro = (n: number) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(n);

// Data odierna in ora locale: con toISOString(), tra le 00:00 e le 02:00
// italiane un nuovo movimento veniva datato al giorno precedente.
const todayISO = () => {
  const d = new Date();
  const m = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
};
// movimenti.data e' una stringa "YYYY-MM-DD": va riletta come data locale
// (non UTC) o un giorno vicino alla mezzanotte finirebbe nel giorno sbagliato.
const dateFromDataStr = (s: string) => new Date(s + 'T00:00:00');

interface CassaPageProps {
  initialOpen?: MovimentoTipo | null;
  onOpenHandled?: () => void;
  resetSignal?: number;
}

export function CassaPage({ initialOpen, onOpenHandled, resetSignal }: CassaPageProps) {
  const { officina, utente } = useAuthStore();
  // Persistita (non un semplice useState): un "tira per aggiornare" su una
  // PWA installata puo' far perdere la sezione in cui ci si trovava (es. da
  // Fornitori ricambi si tornava sempre a Movimenti).
  const [sezione, setSezione] = useHistoryState<'movimenti' | 'incassi' | 'fornitori'>(
    'cassa-sezione', 'movimenti', (v) => v === 'movimenti' || v === 'incassi' || v === 'fornitori'
  );
  const [tab, setTab] = useState<CassaTab>('tutti');
  const [movimenti, setMovimenti] = useState<Movimento[]>([]);
  const [dipendenti, setDipendenti] = useState<Utente[]>([]);
  const [loading, setLoading] = useState(true);
  // Stesso selettore periodo di Incassi officina, cosi' i due resoconti si
  // leggono con lo stesso criterio invece di "questo mese" vs "oggi/settimana".
  const [periodo, setPeriodo] = useState<Periodo>('settimana');
  const [search, setSearch] = useState('');
  // Incassi officina (pagamenti alla consegna auto) mostrati anche qui,
  // dentro il tab "Incassi": prima si vedevano solo nella sezione separata.
  const [incassiAuto, setIncassiAuto] = useState<Appuntamento[]>([]);
  // Modifica acconto/totale/ricambi/operaio direttamente da qui, stesso
  // pannello di Incassi officina: prima si poteva solo da quella sezione.
  const editorAuto = usePagamentoEditor();
  const editorAcconto = useAccontoEditor();

  // Spunta rapida sulla riga stessa, senza apire la matita: il costo
  // ricambi e' spesso solo informativo (pagato a blocchi al ricambista),
  // conta come spesa solo quando spuntato.
  const toggleRicambiSubito = async (app: Appuntamento) => {
    if (!app.pagamento) return;
    const nuovoPagamento = {
      ...app.pagamento,
      ricambi_pagati_subito: !app.pagamento.ricambi_pagati_subito,
      fornitore_pagato_da_cliente: false,
    };
    setIncassiAuto((prev) => prev.map((a) => (a.id === app.id ? { ...a, pagamento: nuovoPagamento } : a)));
    controlla(await supabase.from('appuntamenti').update({ pagamento: nuovoPagamento }).eq('id', app.id));
  };

  // Idem, per il caso in cui e' il cliente a pagare il fornitore dei
  // ricambi direttamente: mutuamente esclusiva con "pagati subito".
  const toggleFornitorePagatoDaCliente = async (app: Appuntamento) => {
    if (!app.pagamento) return;
    const nuovoPagamento = {
      ...app.pagamento,
      fornitore_pagato_da_cliente: !app.pagamento.fornitore_pagato_da_cliente,
      ricambi_pagati_subito: false,
    };
    setIncassiAuto((prev) => prev.map((a) => (a.id === app.id ? { ...a, pagamento: nuovoPagamento } : a)));
    controlla(await supabase.from('appuntamenti').update({ pagamento: nuovoPagamento }).eq('id', app.id));
  };

  // Spunta rapida sulla riga, come toggleRicambiSubito ma per le spese
  // lavorazione di Revisione Gianni/Centraline Daniele.
  const toggleSpeseLavorazioneConta = async (m: Movimento) => {
    const nuovoValore = m.spese_lavorazione_conta === false;
    setMovimenti((prev) => prev.map((mm) => (mm.id === m.id ? { ...mm, spese_lavorazione_conta: nuovoValore } : mm)));
    controlla(await supabase.from('movimenti').update({ spese_lavorazione_conta: nuovoValore }).eq('id', m.id));
  };

  // Nuovo movimento
  const [showForm, setShowForm] = useState(false);
  // Il modulo si apre in cima alla pagina: cliccando la matita su un
  // movimento in fondo a un elenco lungo, senza scorrere fino a qui
  // sembrava che non fosse successo nulla.
  const formRef = useRef<HTMLDivElement>(null);
  // Id del movimento in modifica; null quando se ne sta creando uno nuovo.
  const [editId, setEditId] = useState<string | null>(null);
  const [newTipo, setNewTipo] = useState<MovimentoTipo>('incasso_extra');
  const [newImporto, setNewImporto] = useState('');
  const [newDescrizione, setNewDescrizione] = useState('');
  // Solo Revisione Gianni/Centraline Daniele: di chi e' il pezzo, per
  // ritrovare facilmente le lavorazioni passate di un cliente.
  const [newClienteNome, setNewClienteNome] = useState('');
  const [newMetodo, setNewMetodo] = useState<MetodoPagamento>('contanti');
  const [newData, setNewData] = useState<string>(todayISO());
  const [newDipendenteId, setNewDipendenteId] = useState<string>('');
  const [newSpeseLavorazione, setNewSpeseLavorazione] = useState('');
  // Come "conta come spesa" sul costo ricambi di una consegna auto: non
  // sempre la spesa lavorazione e' davvero un costo per l'officina (es. la
  // paga di tasca sua il collaboratore esterno).
  const [newSpeseLavorazioneConta, setNewSpeseLavorazioneConta] = useState(true);
  // Solo per Revisione (Gianni)/Centraline (Daniele): si puo' registrare la
  // lavorazione appena iniziata, senza ancora importo/spese lavorazione
  // (si conoscono solo a fine lavoro), e completarla dopo.
  const [newStatoLavorazione, setNewStatoLavorazione] = useState<'completato' | 'in_lavorazione'>('completato');
  const [newNote, setNewNote] = useState('');
  // Form per aggiungere un ricambio comprato su una lavorazione ancora in
  // corso (Revisione Gianni/Centraline Daniele): id del movimento aperto.
  const [aggiungendoRicambioA, setAggiungendoRicambioA] = useState<string | null>(null);
  const [ricLavDesc, setRicLavDesc] = useState('');
  const [ricLavImporto, setRicLavImporto] = useState('');
  // Come "conta come spesa" sul costo ricambi di una consegna auto: non
  // sempre un ricambio comprato per la lavorazione e' davvero un costo per
  // l'officina (es. lo paga di tasca sua il collaboratore esterno).
  const [ricLavContaSpesa, setRicLavContaSpesa] = useState(true);
  const [salvandoRicLav, setSalvandoRicLav] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  // Vero quando la tabella movimenti non esiste ancora: la Cassa continua a
  // funzionare salvando sul dispositivo, in attesa di poter sincronizzare.
  const [soloLocale, setSoloLocale] = useState(false);
  const [dettagliLocale, setDettagliLocale] = useState(false);
  // Messaggio grezzo del database quando la tabella non e' raggiungibile:
  // serve a capire se manca davvero o se e' solo la cache delle API.
  const [ultimoErroreDb, setUltimoErroreDb] = useState('');

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(null), 2500); };

  const officinaId = officina?.id;

  const loadMovimenti = useCallback(async () => {
    if (!officinaId) return;
    setLoading(true);
    const { data, error: loadErr } = await supabase
      .from('movimenti')
      .select('*')
      .eq('officina_id', officinaId)
      .order('data', { ascending: false })
      .order('created_at', { ascending: false });

    if (loadErr && isMissingTable(loadErr)) {
      // Il database non e' ancora pronto: si lavora sull'archivio locale.
      setSoloLocale(true);
      setUltimoErroreDb(loadErr.message || 'tabella non raggiungibile');
      setError('');
      setMovimenti(leggiLocali(officinaId));
      setLoading(false);
      return;
    }

    setSoloLocale(false);
    setUltimoErroreDb('');
    if (loadErr) {
      // Senza questo controllo un errore di lettura veniva mostrato come
      // "Nessun movimento", con saldo a zero per un mese che invece ne ha.
      setError('Errore nel caricamento dei movimenti: ' + loadErr.message);
      setMovimenti([]);
      setLoading(false);
      return;
    }

    setError('');
    const remoti = (data as Movimento[]) || [];

    // La tabella ora esiste: carica i movimenti salvati sul dispositivo.
    const locali = leggiLocali(officinaId);
    if (locali.length > 0) {
      const { error: syncErr } = await supabase
        .from('movimenti')
        .insert(locali.map(perSupabase));
      if (syncErr) {
        setError('Movimenti salvati sul dispositivo non ancora sincronizzati: ' + syncErr.message);
        setMovimenti([...locali, ...remoti]);
        setLoading(false);
        return;
      }
      svuotaLocali(officinaId);
      showToast(`${locali.length} movimenti sincronizzati con il database`);
      const { data: aggiornati } = await supabase
        .from('movimenti')
        .select('*')
        .eq('officina_id', officinaId)
        .order('data', { ascending: false })
        .order('created_at', { ascending: false });
      setMovimenti((aggiornati as Movimento[]) || remoti);
      setLoading(false);
      return;
    }

    setMovimenti(remoti);
    setLoading(false);
  }, [officinaId]);

  useEffect(() => {
    loadMovimenti();
    // Realtime
    if (!officinaId) return;
    const ch = supabase
      .channel('movimenti-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'movimenti', filter: `officina_id=eq.${officinaId}` }, () => {
        loadMovimenti();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [officinaId, loadMovimenti]);

  // Il modulo compare in cima alla pagina: senza questo, apparire "senza
  // fare nulla" era l'effetto piu' probabile cliccando la matita mentre
  // si guardava un movimento in fondo a un elenco lungo e scorso in basso.
  useEffect(() => {
    if (showForm) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [showForm, editId]);

  // Il database puo' diventare disponibile mentre l'app e' aperta, e altri
  // dispositivi possono aggiungere movimenti: si ricontrolla al rientro
  // sull'app e, finche' si lavora in locale, anche a intervalli regolari.
  useEffect(() => {
    const ricontrolla = () => {
      if (document.visibilityState === 'visible') loadMovimenti();
    };
    window.addEventListener('focus', ricontrolla);
    document.addEventListener('visibilitychange', ricontrolla);
    const timer = soloLocale ? setInterval(ricontrolla, 60000) : null;
    return () => {
      window.removeEventListener('focus', ricontrolla);
      document.removeEventListener('visibilitychange', ricontrolla);
      if (timer) clearInterval(timer);
    };
  }, [loadMovimenti, soloLocale]);

  // Carica dipendenti (per select anticipo)
  useEffect(() => {
    if (!officinaId) return;
    const loadDip = async () => {
      const { data } = await supabase
        .from('utenti')
        .select('*')
        .eq('officina_id', officinaId)
        .eq('attivo', true)
        .order('nome');
      setDipendenti((data as Utente[]) || []);
    };
    loadDip();
  }, [officinaId]);

  // Incassi officina: stessa query di IncassiOfficina, cosi' i pagamenti
  // alla consegna auto compaiono anche qui dentro il tab "Incassi".
  useEffect(() => {
    if (!officinaId) return;
    const loadIncassiAuto = async () => {
      const { data } = await supabase
        .from('appuntamenti')
        .select('*, clienti(nome), veicoli(marca,modello,targa)')
        .eq('officina_id', officinaId)
        .eq('stato', 'consegnato')
        .not('pagamento', 'is', null)
        .order('data_ora', { ascending: false })
        .limit(500);
      setIncassiAuto((data as Appuntamento[]) || []);
    };
    loadIncassiAuto();
    const ch = supabase
      .channel('movimenti-incassi-auto-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appuntamenti', filter: `officina_id=eq.${officinaId}` }, () => loadIncassiAuto())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [officinaId]);

  // Apri modulo prefilled da FAB
  useEffect(() => {
    if (initialOpen) {
      setNewTipo(initialOpen);
      resetForm(initialOpen);
      setShowForm(true);
      onOpenHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpen]);

  // Cliccare di nuovo sul tab Cassa mentre e' gia' attivo torna alla vista
  // principale (movimenti, form chiuso) invece di restare bloccato su
  // Incassi officina o su un modulo a meta'.
  useEffect(() => {
    if (resetSignal === undefined) return;
    setSezione('movimenti');
    setShowForm(false);
    setEditId(null);
    setTab('tutti');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  /** Apre il modulo gia' compilato con i dati di un movimento esistente. */
  const iniziaModifica = (m: Movimento) => {
    setEditId(m.id);
    setNewTipo(m.tipo);
    setNewImporto(m.stato === 'in_lavorazione' ? '' : String(m.importo).replace('.', ','));
    setNewDescrizione(m.descrizione || '');
    setNewClienteNome(m.cliente_nome || '');
    setNewMetodo((m.metodo_pagamento as MetodoPagamento) || 'contanti');
    setNewData(m.data);
    setNewDipendenteId(m.dipendente_id || '');
    setNewSpeseLavorazione(m.spese_lavorazione != null ? String(m.spese_lavorazione).replace('.', ',') : '');
    setNewSpeseLavorazioneConta(m.spese_lavorazione_conta !== false);
    setNewStatoLavorazione(m.stato === 'in_lavorazione' ? 'in_lavorazione' : 'completato');
    setNewNote(m.note || '');
    setError('');
    setShowForm(true);
  };

  const annullaModifica = () => {
    setEditId(null);
    resetForm();
    setShowForm(false);
  };

  const resetForm = (tipo: MovimentoTipo = newTipo) => {
    setNewTipo(tipo);
    setNewImporto('');
    setNewDescrizione('');
    setNewClienteNome('');
    setNewMetodo('contanti');
    setNewData(todayISO());
    setNewDipendenteId('');
    setNewSpeseLavorazione('');
    setNewSpeseLavorazioneConta(true);
    setNewStatoLavorazione('completato');
    setNewNote('');
    setError('');
    setEditId(null);
  };

  const salvaMovimento = async () => {
    if (!officinaId) return;
    // Una Revisione (Gianni)/Centraline (Daniele) "in lavorazione" non ha
    // ancora importo/spese lavorazione: si conoscono solo a fine lavoro,
    // basta la descrizione per segnare che il lavoro e' iniziato.
    const inLavorazione = TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo) && newStatoLavorazione === 'in_lavorazione';
    const importo = inLavorazione ? 0 : parseFloat((newImporto || '').replace(',', '.'));
    if (!inLavorazione && (!Number.isFinite(importo) || importo <= 0)) { setError('Inserisci un importo valido'); return; }
    if (!newDescrizione.trim()) { setError('Inserisci una descrizione'); return; }
    if (newTipo === 'spesa_dipendente' && !newDipendenteId) {
      setError('Seleziona il dipendente'); return;
    }
    if (newTipo === 'spesa_titolare' && !newDipendenteId) {
      setError('Seleziona il titolare'); return;
    }
    setSaving(true);
    setError('');

    const dati = {
      officina_id: officinaId,
      tipo: newTipo,
      importo,
      descrizione: newDescrizione.trim(),
      cliente_nome: TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo) ? (newClienteNome.trim() || null) : null,
      metodo_pagamento: newMetodo,
      data: newData,
      dipendente_id: newDipendenteId || null,
      created_by: utente?.id || null,
      note: newNote.trim() || null,
      spese_lavorazione: TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo) && !inLavorazione
        ? (parseFloat((newSpeseLavorazione || '').replace(',', '.')) || null)
        : null,
      // La colonna non accetta null (NOT NULL DEFAULT true): per i tipi
      // diversi da Revisione Gianni/Centraline Daniele il valore e' comunque
      // ignorato ovunque (spesaMovimento lo guarda solo per quei due tipi),
      // quindi true va bene sempre quando il quadratino non si applica.
      spese_lavorazione_conta: TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo) && !inLavorazione ? newSpeseLavorazioneConta : true,
      stato: TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo) ? newStatoLavorazione : null,
    };

    // --- Modifica di un movimento esistente ---
    if (editId) {
      const inLocale = movimenti.some((m) => m.id === editId && isLocale(m));
      if (inLocale) {
        aggiornaLocale(officinaId, editId, dati as Partial<Movimento>);
        setMovimenti((prev) => prev.map((m) => (m.id === editId ? { ...m, ...dati } as Movimento : m)));
      } else {
        const { error: updErr } = await supabase.from('movimenti').update(dati).eq('id', editId);
        if (updErr) {
          setSaving(false);
          setError('Modifica non salvata: ' + updErr.message);
          return;
        }
        setMovimenti((prev) => prev.map((m) => (m.id === editId ? { ...m, ...dati } as Movimento : m)));
      }
      setSaving(false);
      resetForm();
      setShowForm(false);
      showToast('Movimento aggiornato');
      return;
    }

    // Salvataggio sul dispositivo quando il database non ha ancora la tabella.
    const salvaInLocale = () => {
      const creato = aggiungiLocale(officinaId, dati as Omit<Movimento, 'id' | 'created_at'>);
      setSoloLocale(true);
      setMovimenti((prev) => [creato, ...prev]);
      setSaving(false);
      resetForm();
      setShowForm(false);
      showToast('Movimento salvato su questo dispositivo');
    };

    // Si prova sempre il database, anche se l'ultimo tentativo era fallito:
    // cosi' appena la tabella diventa disponibile il salvataggio torna
    // condiviso da solo, senza che l'utente debba fare nulla.
    const { error: err, skipped } = await insertTolerant(
      'movimenti', dati, ['officina_id', 'tipo', 'importo']
    );

    if (err && isMissingTable(err)) {
      salvaInLocale();
      return;
    }

    setSaving(false);
    if (err) {
      // Questo dispositivo e' rimasto agganciato a una sessione non
      // autenticata (es. sessione "demo" di riserva): il rimedio e'
      // sempre uscire e rientrare qui, non un problema del database.
      setError(
        isAuthMismatch(err)
          ? 'Sessione non valida su questo dispositivo: esci e rientra con email e password, poi riprova.'
          : 'Errore: ' + err.message
      );
      return;
    }
    resetForm();
    setShowForm(false);
    showToast(
      skipped.length > 0
        ? `Movimento registrato (campi non supportati dal database: ${skipped.join(', ')})`
        : 'Movimento registrato'
    );
    loadMovimenti();
  };

  const apriAggiungiRicambioLavorazione = (m: Movimento) => {
    setAggiungendoRicambioA(m.id);
    setRicLavDesc('');
    setRicLavImporto('');
    setRicLavContaSpesa(true);
  };

  // Ricambio comprato per una lavorazione ancora in corso (Revisione
  // Gianni/Centraline Daniele): stesso meccanismo dei ricambi comprati per
  // un appuntamento ancora in lavorazione — crea un movimento "spesa
  // officina" a parte, datato a oggi (conta subito nel resoconto del
  // giorno giusto), e lo registra anche sulla lavorazione come promemoria.
  // Se non conta come spesa (es. lo paga il collaboratore di tasca sua),
  // resta solo il promemoria, senza nessun movimento di cassa.
  const salvaRicambioLavorazione = async (m: Movimento) => {
    if (!officinaId || !ricLavImporto) return;
    const importo = parseFloat((ricLavImporto || '').replace(',', '.'));
    if (!Number.isFinite(importo) || importo <= 0) return;
    setSalvandoRicLav(true);
    const cfg = findTipo(m.tipo);
    const data = todayISO();
    let movimentoId: string | undefined;
    if (ricLavContaSpesa) {
      const { data: movimento, error: movErr } = await supabase
        .from('movimenti')
        .insert({
          officina_id: officinaId,
          tipo: 'spesa_officina',
          importo,
          descrizione: `Ricambi — ${cfg.label}: ${m.descrizione}${ricLavDesc.trim() ? ` (${ricLavDesc.trim()})` : ''}`,
          metodo_pagamento: 'contanti',
          data,
          dipendente_id: null,
          created_by: utente?.id || null,
          note: null,
          spese_lavorazione: null,
        })
        .select()
        .single();
      if (movErr || !movimento) {
        setSalvandoRicLav(false);
        alert('Ricambi non salvati: ' + (movErr?.message || 'errore sconosciuto'));
        return;
      }
      movimentoId = movimento.id;
    }
    setSalvandoRicLav(false);

    const nuovoRicambio = {
      data_acquisto: data,
      importo,
      descrizione: ricLavDesc.trim() || undefined,
      movimento_id: movimentoId,
      conta_come_spesa: ricLavContaSpesa,
    };
    const nuoviRicambi = [...(m.ricambi_acquistati || []), nuovoRicambio];
    const { error: updErr } = await supabase.from('movimenti').update({ ricambi_acquistati: nuoviRicambi }).eq('id', m.id);
    if (updErr) { alert('Promemoria non salvato: ' + updErr.message); }
    setMovimenti((prev) => prev.map((mm) => (mm.id === m.id ? { ...mm, ricambi_acquistati: nuoviRicambi } : mm)));
    setAggiungendoRicambioA(null);
    loadMovimenti();
  };

  const eliminaMovimento = async (id: string) => {
    if (!confirm('Eliminare questo movimento?')) return;
    // I movimenti non ancora sincronizzati esistono solo sul dispositivo.
    const daEliminare = movimenti.find((m) => m.id === id);
    if (officinaId && daEliminare && isLocale(daEliminare)) {
      rimuoviLocale(officinaId, id);
      setMovimenti((prev) => prev.filter((m) => m.id !== id));
      showToast('Movimento eliminato');
      return;
    }
    const { error: delErr } = await supabase.from('movimenti').delete().eq('id', id);
    if (delErr) {
      setError('Movimento non eliminato: ' + delErr.message);
      return;
    }
    setMovimenti((prev) => prev.filter((m) => m.id !== id));
    showToast('Movimento eliminato');
  };

  const filteredByTab = useMemo(() => {
    if (tab === 'tutti') return movimenti;
    // "Da incassare" e "Consegna auto/moto" riguardano solo le consegne,
    // mai i movimenti manuali (che non hanno un concetto di acconto).
    if (tab === 'da_incassare' || tab === 'consegna_auto') return [];
    if (tab === 'dipendenti') {
      return movimenti.filter((m) => m.tipo === 'anticipo_dipendente' || m.tipo === 'spesa_dipendente');
    }
    return movimenti.filter((m) => m.tipo === tab);
  }, [movimenti, tab]);

  // Data di riferimento per il periodo selezionato: di base "adesso", ma
  // navigabile avanti/indietro (es. la settimana di due mesi fa), o
  // sostituita del tutto da un intervallo di date scelto a mano.
  const [riferimento, setRiferimento] = useState(() => new Date());
  const [rangeCustom, setRangeCustom] = useState<{ inizio: string; fine: string } | null>(null);
  const [mostraRangeForm, setMostraRangeForm] = useState(false);
  const [rangeInizio, setRangeInizio] = useState('');
  const [rangeFine, setRangeFine] = useState('');

  // Sostituisce inPeriodo() ovunque in questa pagina: se c'e' un intervallo
  // scelto a mano usa quello, altrimenti il periodo+riferimento normali.
  const inRangeSelezionato = useCallback(
    (d: Date) => {
      if (rangeCustom) {
        const k = dayKey(d);
        return k >= rangeCustom.inizio && k <= rangeCustom.fine;
      }
      return inPeriodo(d, periodo, riferimento);
    },
    [rangeCustom, periodo, riferimento]
  );

  const navigaPeriodo = (offset: number) => {
    setRangeCustom(null);
    setRiferimento((prev) => {
      const d = new Date(prev);
      if (periodo === 'giorno') d.setDate(d.getDate() + offset);
      else if (periodo === 'settimana') d.setDate(d.getDate() + offset * 7);
      else if (periodo === 'mese') d.setMonth(d.getMonth() + offset);
      else d.setFullYear(d.getFullYear() + offset);
      return d;
    });
  };

  const applicaRangeCustom = () => {
    if (!rangeInizio || !rangeFine) return;
    setRangeCustom(rangeInizio <= rangeFine ? { inizio: rangeInizio, fine: rangeFine } : { inizio: rangeFine, fine: rangeInizio });
    setMostraRangeForm(false);
  };

  const periodoLabel = useMemo(() => {
    const fmtG = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
    if (rangeCustom) return `${fmtG(rangeCustom.inizio)} – ${fmtG(rangeCustom.fine)}`;
    if (periodo === 'giorno') return riferimento.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (periodo === 'settimana') {
      const inizio = new Date(riferimento);
      const g = (inizio.getDay() + 6) % 7;
      inizio.setDate(inizio.getDate() - g);
      const fine = new Date(inizio);
      fine.setDate(fine.getDate() + 6);
      return `${inizio.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })} – ${fine.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    }
    if (periodo === 'mese') return riferimento.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    return riferimento.getFullYear().toString();
  }, [periodo, riferimento, rangeCustom]);

  // Le consegne auto hanno ora un tab dedicato ("Consegna auto/moto"): non
  // compaiono piu' anche dentro "Incassi" (che resta solo gli incasso_extra
  // manuali), solo in Tutti / Da incassare / Consegna auto-moto.
  const mostraIncassiAuto = tab === 'tutti' || tab === 'da_incassare' || tab === 'consegna_auto';

  // Con una ricerca attiva si cerca su tutto lo storico (per targa/nome),
  // non solo nel periodo selezionato: altrimenti un veicolo fuori dal
  // periodo mostrato sembrerebbe non trovato, anche se esiste.
  const q = search.trim().toLowerCase();

  const incassiAutoInRange = useMemo(() => {
    if (!mostraIncassiAuto) return [];
    const base = q
      ? incassiAuto.filter((a) =>
          a.clienti?.nome?.toLowerCase().includes(q) ||
          a.veicoli?.targa?.toLowerCase().includes(q) ||
          a.veicoli?.marca?.toLowerCase().includes(q) ||
          a.veicoli?.modello?.toLowerCase().includes(q)
        )
      : incassiAuto.filter((a) => inRangeSelezionato(dataIncasso(a)));
    // "Da incassare" mostra solo le consegne con un resto ancora da pagare,
    // a prescindere dal periodo: un acconto vecchio non ancora saldato va
    // visto finche' non viene chiuso, non solo finche' dura il periodo.
    return tab === 'da_incassare' ? base.filter((a) => restoDaIncassare(a) > 0) : base;
  }, [incassiAuto, inRangeSelezionato, mostraIncassiAuto, q, tab]);

  // Lista mostrata sotto: rispetta il filtro per tipo selezionato, e la
  // ricerca (per descrizione, cliente o nome dipendente/titolare) quando attiva.
  const monthMovimenti = useMemo(() => {
    if (q) {
      return filteredByTab.filter((m) => {
        const dip = m.dipendente_id ? dipendenti.find((d) => d.id === m.dipendente_id) : null;
        return m.descrizione?.toLowerCase().includes(q) || m.cliente_nome?.toLowerCase().includes(q) || dip?.nome?.toLowerCase().includes(q);
      });
    }
    return filteredByTab.filter((m) => inRangeSelezionato(dateFromDataStr(m.data)));
  }, [filteredByTab, inRangeSelezionato, q, dipendenti]);

  // Il riepilogo in cima rappresenta la cassa del periodo nel suo complesso:
  // se seguisse il filtro per tipo mostrerebbe incassi o spese sempre a zero.
  const monthTutti = useMemo(
    () => movimenti.filter((m) => inRangeSelezionato(dateFromDataStr(m.data))),
    [movimenti, inRangeSelezionato]
  );

  const incassiAutoTotaliInRange = useMemo(
    () => incassiAuto.filter((a) => inRangeSelezionato(dataIncasso(a))),
    [incassiAuto, inRangeSelezionato]
  );

  const totalIncassi = useMemo(
    () =>
      monthTutti.reduce((a, m) => a + incassoMovimento(m), 0) +
      incassiAutoTotaliInRange.reduce((a, app) => a + incassatoAuto(app), 0),
    [monthTutti, incassiAutoTotaliInRange]
  );
  const totalSpese = useMemo(
    () =>
      monthTutti.filter((m) => m.tipo !== 'spesa_titolare' && m.tipo !== 'spesa_affitto').reduce((a, m) => a + spesaMovimento(m), 0) +
      incassiAutoTotaliInRange.reduce((a, app) => a + spesaRicambi(app.pagamento), 0),
    [monthTutti, incassiAutoTotaliInRange]
  );
  // Le spese del titolare sono prelievi personali, non costi dell'officina:
  // tenute fuori dal riquadro "Spese" (che mostra solo i costi operativi) e
  // mostrate a parte, ma restano sottratte dal saldo cassa perche' quei
  // soldi sono comunque usciti davvero.
  const totalSpeseTitolare = useMemo(
    () => monthTutti.filter((m) => m.tipo === 'spesa_titolare').reduce((a, m) => a + spesaMovimento(m), 0),
    [monthTutti]
  );
  // Stessa logica delle spese titolare: l'affitto e' una spesa fissa, mostrata
  // a parte invece che dentro "Spese" per non confonderla con i costi
  // variabili dell'officina.
  const totalSpesaAffitto = useMemo(
    () => monthTutti.filter((m) => m.tipo === 'spesa_affitto').reduce((a, m) => a + spesaMovimento(m), 0),
    [monthTutti]
  );
  const totaleSpeseComplessivo = totalSpese + totalSpeseTitolare + totalSpesaAffitto;
  const saldo = totalIncassi - totaleSpeseComplessivo;
  const totalDaIncassare = useMemo(
    () => incassiAutoTotaliInRange.reduce((a, app) => a + restoDaIncassare(app), 0),
    [incassiAutoTotaliInRange]
  );

  // Raggruppa per giorno, movimenti manuali e incassi auto insieme.
  const byDay = useMemo(() => {
    const map = new Map<string, { movimenti: Movimento[]; auto: Appuntamento[] }>();
    monthMovimenti.forEach((m) => {
      if (!map.has(m.data)) map.set(m.data, { movimenti: [], auto: [] });
      map.get(m.data)!.movimenti.push(m);
    });
    incassiAutoInRange.forEach((a) => {
      const d = dataIncasso(a);
      const mm = (d.getMonth() + 1).toString().padStart(2, '0');
      const dd = d.getDate().toString().padStart(2, '0');
      const giorno = `${d.getFullYear()}-${mm}-${dd}`;
      if (!map.has(giorno)) map.set(giorno, { movimenti: [], auto: [] });
      map.get(giorno)!.auto.push(a);
    });
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [monthMovimenti, incassiAutoInRange]);

  const showDipendenteField = newTipo === 'spesa_dipendente' || newTipo === 'spesa_titolare';
  const dipendenteFieldLabel = newTipo === 'spesa_titolare' ? 'Titolare *' : 'Dipendente *';
  const showStatoLavorazione = TIPI_CON_SPESE_LAVORAZIONE.includes(newTipo);
  const formInLavorazione = showStatoLavorazione && newStatoLavorazione === 'in_lavorazione';

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">Cassa</h2>
        {sezione === 'movimenti' && (
          <button
            onClick={() => { resetForm(); setShowForm(!showForm); }}
            className="px-3 py-1.5 bg-blue-600 text-white text-xs font-bold rounded-lg hover:bg-blue-700 cursor-pointer"
          >
            {showForm ? '✗ Chiudi' : '+ Nuovo movimento'}
          </button>
        )}
      </div>

      {/* Movimenti (cassa manuale) vs Incassi officina (pagamenti alla consegna) vs Fornitori ricambi */}
      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => setSezione('movimenti')}
          className={`py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            sezione === 'movimenti' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          💶 Movimenti
        </button>
        <button
          onClick={() => setSezione('incassi')}
          className={`py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            sezione === 'incassi' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          🚗 Incassi officina
        </button>
        <button
          onClick={() => setSezione('fornitori')}
          className={`py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            sezione === 'fornitori' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          🔧 Fornitori ricambi
        </button>
      </div>

      {sezione === 'incassi' && <IncassiOfficina officinaId={officinaId} />}
      {sezione === 'fornitori' && <FornitoriRicambi officinaId={officinaId} />}

      {sezione === 'movimenti' && (
      <>
      {toast && (
        <div className="p-2.5 rounded-lg bg-gray-900 text-white text-xs text-center">{toast}</div>
      )}

      {/* Form nuovo movimento */}
      {showForm && (
        <div ref={formRef}>
        <Card className="!p-4 space-y-3 !border-blue-200 !bg-blue-50/40">
          <div className="text-sm font-bold text-gray-900">
            {editId ? 'Modifica movimento' : 'Nuovo movimento'}
          </div>

          {/* Tipo */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Tipo movimento</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {TIPI_SELEZIONABILI.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setNewTipo(t.id)}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    newTipo === t.id
                      ? 'border-blue-500 bg-white'
                      : 'border-gray-200 bg-white/50 hover:border-gray-300'
                  }`}
                >
                  <div className="text-lg">{t.icon}</div>
                  <div className="text-[11px] font-semibold text-gray-900">{t.short}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Stato: solo per Revisione (Gianni) e Centraline (Daniele) */}
          {showStatoLavorazione && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Stato</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewStatoLavorazione('in_lavorazione')}
                  className={`p-2 rounded-lg border-2 text-xs font-semibold cursor-pointer transition-colors ${
                    newStatoLavorazione === 'in_lavorazione' ? 'border-amber-500 bg-amber-50 text-amber-800' : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  🔧 In lavorazione
                </button>
                <button
                  type="button"
                  onClick={() => setNewStatoLavorazione('completato')}
                  className={`p-2 rounded-lg border-2 text-xs font-semibold cursor-pointer transition-colors ${
                    newStatoLavorazione === 'completato' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  ✅ Completata
                </button>
              </div>
              {formInLavorazione && (
                <p className="text-[11px] text-gray-400 mt-1">
                  Solo descrizione e data per ora: importo e spese lavorazione li inserisci quando la completi. Nel frattempo puoi già segnare i ricambi comprati per questo lavoro.
                </p>
              )}
            </div>
          )}

          {/* Importo + Data */}
          <div className="grid grid-cols-2 gap-2">
            {!formInLavorazione && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Importo (€) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newImporto}
                  onChange={(e) => setNewImporto(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Data</label>
              <input
                type="date"
                value={newData}
                onChange={(e) => setNewData(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Spese lavorazione: solo per Revisione Gianni e Centraline Daniele, e solo a lavoro completato */}
          {showStatoLavorazione && !formInLavorazione && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Spese lavorazione (€)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={newSpeseLavorazione}
                onChange={(e) => setNewSpeseLavorazione(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <label className="flex items-center gap-1.5 mt-1.5 text-[11px] text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newSpeseLavorazioneConta}
                  onChange={(e) => setNewSpeseLavorazioneConta(e.target.checked)}
                  className="rounded"
                />
                Conta come spesa (altrimenti la paga di tasca sua il collaboratore)
              </label>
            </div>
          )}

          {/* Descrizione */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Descrizione *</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newDescrizione}
                onChange={(e) => setNewDescrizione(e.target.value)}
                placeholder="Es: Vendita olio motore / Fattura fornitore / Prelievo cassa"
                className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <VoiceButton onResult={setNewDescrizione} />
            </div>
          </div>

          {/* Cliente: solo Revisione Gianni/Centraline Daniele, per ritrovare facilmente le lavorazioni passate */}
          {showStatoLavorazione && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Cliente (opzionale)</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newClienteNome}
                  onChange={(e) => setNewClienteNome(e.target.value)}
                  placeholder="Es: Mario Rossi"
                  className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <VoiceButton onResult={setNewClienteNome} />
              </div>
            </div>
          )}

          {/* A chi si riferisce: dipendente per spesa dipendente, titolare per spesa titolare */}
          {showDipendenteField && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">{dipendenteFieldLabel}</label>
              <select
                value={newDipendenteId}
                onChange={(e) => setNewDipendenteId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{newTipo === 'spesa_titolare' ? 'Seleziona titolare...' : 'Seleziona dipendente...'}</option>
                {dipendenti.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nome}{d.ruolo ? ` (${d.ruolo})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Metodo pagamento */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Metodo</label>
            <div className="grid grid-cols-3 gap-1.5">
              {METODI.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setNewMetodo(m.id)}
                  className={`p-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer border ${
                    newMetodo === m.id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <span>{m.icon}</span> {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Note */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Note (opzionale)</label>
            <div className="flex items-start gap-2">
              <textarea
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="Note aggiuntive..."
                rows={2}
                className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              />
              <VoiceButton onResult={setNewNote} />
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg p-2">
              ⚠️ {error}
            </div>
          )}

          <div className="flex gap-2">
            <Button onClick={salvaMovimento} loading={saving} fullWidth>
              {editId ? '💾 Salva modifiche' : '💾 Salva movimento'}
            </Button>
            {editId && (
              <Button variant="secondary" onClick={annullaModifica} disabled={saving}>
                Annulla
              </Button>
            )}
          </div>
        </Card>
        </div>
      )}

      {soloLocale && (
        // Avviso, non errore: la cassa funziona. Va tenuto discreto ma
        // visibile, perche' i dati non sono ancora condivisi tra dispositivi.
        <div className="px-3 py-2 rounded-xl bg-slate-100">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => setDettagliLocale((v) => !v)}
              className="text-[11px] text-slate-600 cursor-pointer text-left"
            >
              💾 Salvataggio su questo dispositivo · {dettagliLocale ? 'nascondi' : 'dettagli'}
            </button>
            <span className="text-[11px] text-slate-400 shrink-0">
              {loading ? 'verifica…' : 'in attesa del database'}
            </span>
          </div>
          {dettagliLocale && (
            <div className="text-[11px] text-slate-600 leading-snug mt-1.5">
              La cassa funziona normalmente, ma la tabella sul database non e'
              raggiungibile: i movimenti restano <strong>su questo dispositivo</strong>,
              non si vedono dagli altri e andrebbero persi svuotando i dati del browser.
              Appena sarà raggiungibile verranno caricati automaticamente.
              {ultimoErroreDb && (
                <div className="mt-1.5 p-1.5 rounded bg-white text-[10px] font-mono text-slate-500 break-words">
                  {ultimoErroreDb}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ricerca per targa o nome cliente/dipendente */}
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Cerca per targa o nome..."
        className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />

      {/* Selettore periodo + Totali */}
      <Card className="!p-4">
        <div className="text-xs font-semibold text-gray-500 mb-2">Riepilogo</div>
        <div className="grid grid-cols-4 gap-1.5 mb-2">
          {PERIODI.map((p) => (
            <button
              key={p.id}
              onClick={() => { setPeriodo(p.id); setRangeCustom(null); setMostraRangeForm(false); }}
              className={`py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                periodo === p.id && !rangeCustom ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Naviga avanti/indietro nel periodo scelto (es. la settimana di due mesi fa) */}
        {!rangeCustom && (
          <div className="flex items-center justify-between mb-2">
            <button
              onClick={() => navigaPeriodo(-1)}
              className="p-1.5 rounded-lg hover:bg-gray-100 cursor-pointer text-gray-500"
              aria-label="Periodo precedente"
            >
              ‹
            </button>
            <div className="text-center">
              <div className="text-[11px] font-semibold text-gray-700 capitalize">{periodoLabel}</div>
              <button
                onClick={() => setRiferimento(new Date())}
                className="text-[10px] text-blue-600 hover:underline cursor-pointer"
              >
                Torna a oggi
              </button>
            </div>
            <button
              onClick={() => navigaPeriodo(1)}
              className="p-1.5 rounded-lg hover:bg-gray-100 cursor-pointer text-gray-500"
              aria-label="Periodo successivo"
            >
              ›
            </button>
          </div>
        )}

        {/* Intervallo di date scelto a mano, al posto di giorno/settimana/mese/anno */}
        {rangeCustom ? (
          <div className="flex items-center justify-between mb-3 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5">
            <span className="text-[11px] font-semibold text-blue-800">📅 {periodoLabel}</span>
            <button onClick={() => setRangeCustom(null)} className="text-[11px] text-blue-600 hover:underline cursor-pointer shrink-0">
              Annulla intervallo
            </button>
          </div>
        ) : (
          <button
            onClick={() => setMostraRangeForm((v) => !v)}
            className="w-full text-center text-[11px] text-blue-600 hover:underline cursor-pointer mb-3"
          >
            {mostraRangeForm ? 'Chiudi' : '📅 Scegli un intervallo di date personalizzato'}
          </button>
        )}
        {mostraRangeForm && !rangeCustom && (
          <div className="flex items-end gap-2 mb-3">
            <div className="flex-1">
              <label className="text-[10px] text-gray-400 block mb-0.5">Da</label>
              <DateField value={rangeInizio} onChange={setRangeInizio} className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="flex-1">
              <label className="text-[10px] text-gray-400 block mb-0.5">A</label>
              <DateField value={rangeFine} onChange={setRangeFine} className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <button
              onClick={applicaRangeCustom}
              disabled={!rangeInizio || !rangeFine}
              className="py-1.5 px-3 rounded-lg bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors shrink-0"
            >
              Applica
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-emerald-700 font-semibold">Incassi</div>
            <div className="text-sm font-bold text-emerald-900">{fmtEuro(totalIncassi)}</div>
          </div>
          <div className="bg-red-50 border border-red-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-red-700 font-semibold">Spese</div>
            <div className="text-sm font-bold text-red-900">{fmtEuro(totalSpese)}</div>
          </div>
          <div className="bg-purple-50 border border-purple-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-purple-700 font-semibold">Spese titolare</div>
            <div className="text-sm font-bold text-purple-900">{fmtEuro(totalSpeseTitolare)}</div>
          </div>
          <div className="bg-pink-50 border border-pink-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-pink-700 font-semibold">Spesa affitto</div>
            <div className="text-sm font-bold text-pink-900">{fmtEuro(totalSpesaAffitto)}</div>
          </div>
          <div className="bg-gray-100 border border-gray-300 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-gray-600 font-semibold">Totale spese</div>
            <div className="text-sm font-bold text-gray-900">{fmtEuro(totaleSpeseComplessivo)}</div>
          </div>
          <div className={`border rounded-xl p-2.5 text-center ${
            saldo >= 0 ? 'bg-blue-50 border-blue-200' : 'bg-orange-50 border-orange-200'
          }`}>
            <div className={`text-[10px] font-semibold ${saldo >= 0 ? 'text-blue-700' : 'text-orange-700'}`}>Saldo</div>
            <div className={`text-sm font-bold ${saldo >= 0 ? 'text-blue-900' : 'text-orange-900'}`}>
              {fmtEuro(saldo)}
            </div>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-center">
            <div className="text-[10px] text-amber-700 font-semibold">Da incassare</div>
            <div className="text-sm font-bold text-amber-900">{fmtEuro(totalDaIncassare)}</div>
          </div>
        </div>
      </Card>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-1">
        {([
          { id: 'tutti', label: 'Tutti', icon: '📒' },
          { id: 'incasso_extra', label: 'Incassi', icon: '💵' },
          { id: 'da_incassare', label: 'Da incassare', icon: '⏳' },
          { id: 'consegna_auto', label: 'Consegna auto/moto', icon: '🚗' },
          { id: 'spesa_officina', label: 'Officina', icon: '🧾' },
          { id: 'spesa_titolare', label: 'Titolare', icon: '👔' },
          { id: 'spesa_affitto', label: 'Affitto', icon: '🏠' },
          { id: 'spesa_autoricambi', label: 'Autoricambi', icon: '🏭' },
          { id: 'spesa_monti', label: 'Monti', icon: '🚙' },
          { id: 'dipendenti', label: 'Dipendenti', icon: '👷' },
          { id: 'spesa_revisione_gianni', label: 'Revisione Gianni', icon: '🔧' },
          { id: 'spesa_centraline_daniele', label: 'Centraline Daniele', icon: '💻' },
        ] as { id: CassaTab; label: string; icon: string }[]).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              tab === t.id
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <span>{t.icon}</span> {t.label}
          </button>
        ))}
      </div>

      {/* Lista movimenti */}
      {loading ? (
        <div className="text-center py-6 text-xs text-gray-400">Caricamento...</div>
      ) : byDay.length === 0 ? (
        <Card className="!p-6 text-center">
          <div className="text-4xl mb-2">📭</div>
          <div className="text-sm text-gray-500">
            {search.trim()
              ? 'Nessun risultato per la ricerca'
              : tab === 'da_incassare'
              ? 'Niente da incassare: tutto saldato'
              : tab === 'consegna_auto'
              ? 'Nessuna consegna auto/moto in questo periodo'
              : 'Nessun movimento in questo periodo'}
          </div>
          {!search.trim() && tab !== 'da_incassare' && tab !== 'consegna_auto' && (
            <div className="text-xs text-gray-400 mt-1">Clicca "+ Nuovo movimento" per iniziare</div>
          )}
        </Card>
      ) : (
        <div className="space-y-3">
          {byDay.map(([giorno, items]) => {
            const dayIncassi =
              items.movimenti.reduce((a, m) => a + incassoMovimento(m), 0) +
              items.auto.reduce((a, app) => a + incassatoAuto(app), 0);
            const daySpese =
              items.movimenti.reduce((a, m) => a + spesaMovimento(m), 0) +
              items.auto.reduce((a, app) => a + spesaRicambi(app.pagamento), 0);
            const daySaldo = dayIncassi - daySpese;
            const dt = new Date(giorno + 'T00:00');
            const label = dt.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
            return (
              <div key={giorno}>
                <div className="flex items-center justify-between px-1 mb-1.5">
                  <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">{label}</div>
                  <div className={`text-[11px] font-semibold ${daySaldo >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {daySaldo >= 0 ? '+' : ''}{fmtEuro(daySaldo)}
                  </div>
                </div>
                <Card className="!p-2 divide-y divide-gray-100">
                  {items.auto.map((app) => {
                    const resto = restoDaIncassare(app);
                    const ricambi = app.pagamento?.costo_ricambi || 0;
                    const inEdit = editorAuto.editingId === app.id;
                    const accontoInEditIdx = (app.acconti || []).findIndex((_, i) => editorAcconto.editingKey === editorAcconto.chiave(app, i));
                    return (
                    <div key={`auto-${app.id}`} className="py-2 px-1 group">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg flex items-center justify-center text-base bg-sky-100">
                          🚗
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-gray-900 truncate">
                            {app.clienti?.nome || 'Cliente'} — consegna auto
                          </div>
                          <div className="text-[11px] text-gray-500 truncate">
                            {[app.veicoli?.marca, app.veicoli?.modello].filter(Boolean).join(' ') || 'Veicolo'}
                            {app.veicoli?.targa && ` · ${app.veicoli.targa}`}
                            {app.pagamento?.stato === 'acconto' && ' · acconto'}
                          </div>
                          {app.problema && (
                            <div className="text-[11px] text-gray-400 truncate">{app.problema}</div>
                          )}
                          {ricambi > 0 && (
                            <>
                              <label
                                onClick={(e) => e.stopPropagation()}
                                className={`flex items-center gap-1.5 text-[11px] truncate cursor-pointer ${app.pagamento?.ricambi_pagati_subito ? 'text-red-500' : 'text-gray-400'}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={!!app.pagamento?.ricambi_pagati_subito}
                                  onChange={() => toggleRicambiSubito(app)}
                                  className="rounded shrink-0"
                                />
                                {app.pagamento?.ricambi_pagati_subito
                                  ? `− Costo ricambi: ${fmtEuro(ricambi)} (conta come spesa)`
                                  : `Costo ricambi: ${fmtEuro(ricambi)} (non conta come spesa)`}
                              </label>
                              {/* Ha senso solo se c'e' un fornitore selezionato per questo lavoro. */}
                              {app.pagamento?.fornitore_ricambi && (
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  className={`flex items-center gap-1.5 text-[11px] truncate cursor-pointer ${app.pagamento?.fornitore_pagato_da_cliente ? 'text-red-500' : 'text-gray-400'}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!app.pagamento?.fornitore_pagato_da_cliente}
                                    onChange={() => toggleFornitorePagatoDaCliente(app)}
                                    className="rounded shrink-0"
                                  />
                                  {app.pagamento?.fornitore_pagato_da_cliente
                                    ? `Pagato dal cliente a ${app.pagamento.fornitore_ricambi === 'monti' ? 'Monti' : 'Autoricambi'} (non incassato)`
                                    : `Non pagato dal cliente a ${app.pagamento.fornitore_ricambi === 'monti' ? 'Monti' : 'Autoricambi'}`}
                                </label>
                              )}
                            </>
                          )}
                          {resto > 0 && (
                            <div className="text-[11px] text-amber-600 truncate">Ancora da incassare: {fmtEuro(resto)}</div>
                          )}
                          {/* Ricambi comprati prima della consegna finale, mentre l'auto
                              era ancora in lavorazione (promemoria sull'appuntamento). */}
                          {app.ricambi_acquistati && app.ricambi_acquistati.length > 0 && (
                            <div className="text-[11px] text-gray-400 mt-0.5 space-y-0.5">
                              {app.ricambi_acquistati.map((r, i) => (
                                <div key={i} className="truncate">
                                  🔧 {fmtEuro(r.importo)} il {new Date(r.data_acquisto).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' })}
                                  {r.descrizione ? ` — ${r.descrizione}` : ''}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-bold text-emerald-600">
                            +{fmtEuro(totaleIncassatoVisualizzato(app))}
                          </div>
                          {/* Versamenti arrivati in giorni diversi dalla consegna (acconti
                              presi prima, o il resto saldato dopo): ognuno col suo importo
                              e la sua data, cosi' si vede da quando viene quel totale. */}
                          {(app.acconti || []).map((acc, i) => (
                            <div key={i} className="flex items-center justify-end gap-1 text-[10px] text-emerald-600">
                              <span>+{fmtEuro(acc.importo)} il {new Date(acc.data_acconto + 'T00:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })}</span>
                              <button onClick={() => editorAcconto.apri(app, i)} className="text-gray-400 hover:text-emerald-600 cursor-pointer" title="Modifica">✏️</button>
                              <button onClick={() => editorAcconto.elimina(app, i)} className="text-gray-400 hover:text-red-600 cursor-pointer" title="Elimina">🗑️</button>
                            </div>
                          ))}
                        </div>
                        {!inEdit && (
                          <button
                            onClick={() => editorAuto.apri(app)}
                            className="text-gray-400 hover:text-emerald-600 cursor-pointer text-xs px-1"
                            title="Modifica acconto e costo ricambi"
                          >
                            ✏️
                          </button>
                        )}
                      </div>
                      {inEdit && <PagamentoEditFields editor={editorAuto} appuntamento={app} />}
                      {accontoInEditIdx >= 0 && <AccontoEditFields editor={editorAcconto} appuntamento={app} index={accontoInEditIdx} />}
                    </div>
                    );
                  })}
                  {items.movimenti.map((m) => {
                    const cfg = findTipo(m.tipo);
                    const dip = m.dipendente_id ? dipendenti.find((d) => d.id === m.dipendente_id) : null;
                    // Per Revisione Gianni/Centraline Daniele l'importo e' un incasso
                    // (pagato dal cliente), non una spesa: solo le "spese lavorazione"
                    // sono la spesa vera e propria pagata al collaboratore esterno.
                    const isIncasso = cfg.sign === 1 || TIPI_CON_SPESE_LAVORAZIONE.includes(m.tipo);
                    const inLavorazione = m.stato === 'in_lavorazione';
                    const ricambiLavorazione = m.ricambi_acquistati || [];
                    const totaleRicambiLavorazione = ricambiLavorazione.filter((r) => r.conta_come_spesa !== false).reduce((s, r) => s + Number(r.importo), 0);
                    const aggiungendoQui = aggiungendoRicambioA === m.id;
                    return (
                      <div key={m.id} className="py-2 px-1 group space-y-1.5">
                        <div className="flex items-center gap-3">
                          <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-base ${cfg.bg}`}>
                            {cfg.icon}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold text-gray-900 truncate">
                              {m.descrizione}{m.cliente_nome && ` — ${m.cliente_nome}`}
                            </div>
                            <div className="text-[11px] text-gray-500 truncate">
                              {cfg.short}
                              {dip && ` · ${dip.nome}`}
                              {m.metodo_pagamento && !inLavorazione && ` · ${m.metodo_pagamento}`}
                            </div>
                            {m.spese_lavorazione != null && (
                              <label
                                onClick={(e) => e.stopPropagation()}
                                className={`flex items-center gap-1.5 text-[11px] truncate cursor-pointer ${m.spese_lavorazione_conta !== false ? 'text-red-500' : 'text-gray-400'}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={m.spese_lavorazione_conta !== false}
                                  onChange={() => toggleSpeseLavorazioneConta(m)}
                                  className="rounded shrink-0"
                                />
                                {m.spese_lavorazione_conta !== false
                                  ? `− Spese lavorazione: ${fmtEuro(m.spese_lavorazione)} (conta come spesa)`
                                  : `Spese lavorazione: ${fmtEuro(m.spese_lavorazione)} (non conta come spesa)`}
                              </label>
                            )}
                            {inLavorazione && totaleRicambiLavorazione > 0 && (
                              <div className="text-[11px] text-red-500 truncate">
                                − Ricambi comprati: {fmtEuro(totaleRicambiLavorazione)}
                              </div>
                            )}
                          </div>
                          {inLavorazione ? (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-1 rounded-full shrink-0">
                              🔧 IN LAVORAZIONE
                            </span>
                          ) : (
                            <div className="text-right shrink-0">
                              <div className={`text-sm font-bold ${isIncasso ? 'text-emerald-600' : 'text-red-600'}`}>
                                {isIncasso ? '+' : '−'}{fmtEuro(Number(m.importo))}
                              </div>
                            </div>
                          )}
                          {inLavorazione && (
                            <button
                              onClick={() => apriAggiungiRicambioLavorazione(m)}
                              className="text-gray-400 hover:text-emerald-600 cursor-pointer text-base font-bold px-1"
                              title="Aggiungi ricambi comprati"
                            >
                              +
                            </button>
                          )}
                          <button
                            onClick={() => iniziaModifica(m)}
                            className="text-gray-400 hover:text-blue-600 cursor-pointer text-xs px-1"
                            title={inLavorazione ? 'Completa la lavorazione' : 'Modifica'}
                          >
                            ✏️
                          </button>
                          <button
                            onClick={() => eliminaMovimento(m.id)}
                            className="text-gray-400 hover:text-red-600 cursor-pointer text-xs px-1"
                            title="Elimina"
                          >
                            🗑️
                          </button>
                        </div>
                        {aggiungendoQui && (
                          <div className="pl-12 space-y-1.5">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={ricLavDesc}
                                onChange={(e) => setRicLavDesc(e.target.value)}
                                placeholder="es. boccole"
                                className="flex-[2] text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                autoFocus
                              />
                              <input
                                type="number"
                                step="0.01"
                                value={ricLavImporto}
                                onChange={(e) => setRicLavImporto(e.target.value)}
                                placeholder="€"
                                className="flex-1 text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                              />
                              <button
                                onClick={() => salvaRicambioLavorazione(m)}
                                disabled={salvandoRicLav || !ricLavImporto}
                                className="py-1.5 px-3 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer transition-colors shrink-0"
                              >
                                {salvandoRicLav ? '...' : 'Salva'}
                              </button>
                              <button
                                onClick={() => setAggiungendoRicambioA(null)}
                                disabled={salvandoRicLav}
                                className="py-1.5 px-2 rounded-lg border border-gray-200 text-gray-600 text-[11px] font-semibold hover:bg-gray-50 disabled:opacity-50 cursor-pointer transition-colors shrink-0"
                              >
                                ✕
                              </button>
                            </div>
                            <label className="flex items-center gap-1.5 text-[11px] text-gray-500 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ricLavContaSpesa}
                                onChange={(e) => setRicLavContaSpesa(e.target.checked)}
                                className="rounded"
                              />
                              Conta come spesa (altrimenti resta solo un promemoria, senza movimento in Cassa)
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </Card>
              </div>
            );
          })}
        </div>
      )}
      </>
      )}
    </div>
  );
}
