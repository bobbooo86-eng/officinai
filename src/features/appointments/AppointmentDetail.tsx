import { useState, useEffect, useMemo } from 'react';
import { Button, Card, Badge, Input } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { STATO_CONFIG, STATI_ORDINE, GRAVITA_CONFIG } from '@/lib/constants';
import { fmtEuro, fmtDataOra, escapeHtml } from '@/lib/format';
import { DateField } from '@/components/DateField';
import { toWhatsAppNumber } from '@/lib/whatsapp';
import { useAuthStore } from '@/stores/authStore';
import { ChatPanel } from '@/features/chat/ChatPanel';
import { PhotoGallery } from '@/features/photos/PhotoGallery';
import { WhatsAppPanel } from '@/features/notifications/WhatsAppPanel';
import { AIDiagnostics } from '@/features/ai/AIDiagnostics';
import { PDFExport, buildPreventivoPdfBlob } from '@/features/estimates/PDFExport';
import { type VoceTariffario, PREZZO_ORA, getSegmentoLabel, getSegmentoVeicolo, buildTariffario } from '@/features/estimates/tariffario';
import { sendStatusUpdate, sendAppointmentConfirmation, sendProposalChange } from '@/lib/email';
import { format, parseISO } from 'date-fns';
import { it as itLocale } from 'date-fns/locale';
import { AccettazioneVeicolo } from './AccettazioneVeicolo';
import { StoricoVeicolo } from './StoricoVeicolo';
import { restoDaIncassare, usePagamentoEditor, PagamentoEditFields, useAccontoEditor, AccontoEditFields } from '@/features/cassa/IncassiOfficina';
import { VoiceButton } from '@/components/VoiceInput';
import type { Appuntamento, Preventivo, PreventivoRiga, FoglioLavoro, Difetto, PagamentoInfo, PagamentoStato, Acconto, RicambioAcquistato } from '@/types/database';

import { controlla } from '@/lib/erroriSalvataggio';
interface Props {
  appuntamento: Appuntamento;
  onBack: () => void;
  /** Apre la scheda cliente completa (tel/email/CF/indirizzo/note, scadenze e foto veicolo):
   * un appuntamento preso al volo crea un cliente/veicolo minimo, da completare qui. */
  onNavigateToCliente?: (clienteId: string) => void;
}

type Tab = 'accettazione' | 'stato' | 'preventivo' | 'foglio' | 'foto' | 'chat' | 'wa' | 'ai';

export function AppointmentDetail({ appuntamento, onBack, onNavigateToCliente }: Props) {
  const [tab, setTab] = useState<Tab>('stato');
  const [app, setApp] = useState(appuntamento);
  const [arrivando, setArrivando] = useState(false);
  const [erroreArrivo, setErroreArrivo] = useState<string | null>(null);
  const [showStorico, setShowStorico] = useState(false);
  // Modifica diretta di data/ora dell'appuntamento: a differenza della
  // "controproposta" (che avvisa il cliente e aspetta la sua conferma),
  // questa aggiorna subito data_ora, per correggere un errore o rispianificare
  // senza dover passare da quel flusso.
  const [editingData, setEditingData] = useState(false);
  const [editDataApp, setEditDataApp] = useState('');
  const [editOraApp, setEditOraApp] = useState('');
  const [savingData, setSavingData] = useState(false);
  const [erroreData, setErroreData] = useState('');
  // Modifica della descrizione del problema/lavoro.
  const [editingProblema, setEditingProblema] = useState(false);
  const [editProblema, setEditProblema] = useState('');
  const [savingProblema, setSavingProblema] = useState(false);
  const [erroreProblema, setErroreProblema] = useState('');
  const [eliminando, setEliminando] = useState(false);
  // Un'unica matita accanto al cestino: modifica insieme nome/telefono
  // del cliente e targa/marca/modello del veicolo (per email/CF/
  // indirizzo/scadenze/foto c'e' il pulsante "Modifica dati del
  // proprietario" che porta alla sua scheda completa).
  const [editingIntestazione, setEditingIntestazione] = useState(false);
  const [editNomeCliente, setEditNomeCliente] = useState('');
  const [editTelCliente, setEditTelCliente] = useState('');
  const [editTarga, setEditTarga] = useState('');
  const [editMarca, setEditMarca] = useState('');
  const [editModello, setEditModello] = useState('');
  const [savingIntestazione, setSavingIntestazione] = useState(false);
  const [erroreIntestazione, setErroreIntestazione] = useState('');

  // Realtime updates
  useEffect(() => {
    const channel = supabase
      .channel(`app-${appuntamento.id}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'appuntamenti',
        filter: `id=eq.${appuntamento.id}`,
      }, (payload) => {
        setApp((prev) => ({ ...prev, ...payload.new }));
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [appuntamento.id]);

  const { utente } = useAuthStore();

  // Auto è "in officina" se stato è oltre prenotato (in_diagnosi, in_lavorazione, ecc.)
  const autoInOfficina = app.stato !== 'richiesta' && app.stato !== 'prenotato';

  const handleAutoArrivata = async () => {
    setArrivando(true);
    setErroreArrivo(null);
    try {
      const { error } = await supabase
        .from('appuntamenti')
        .update({ stato: 'in_diagnosi' })
        .eq('id', app.id);
      if (error) throw error;
      setTab('accettazione');
    } catch (err) {
      console.error('Errore registrazione arrivo:', err);
      setErroreArrivo('Errore durante la registrazione dell\'arrivo. Riprova.');
    } finally {
      setArrivando(false);
    }
  };

  const apriModificaData = () => {
    const d = new Date(app.data_ora);
    const mese = (d.getMonth() + 1).toString().padStart(2, '0');
    const giorno = d.getDate().toString().padStart(2, '0');
    setEditDataApp(`${d.getFullYear()}-${mese}-${giorno}`);
    setEditOraApp(`${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`);
    setErroreData('');
    setEditingData(true);
  };

  const salvaData = async () => {
    if (!editDataApp || !editOraApp) return;
    setSavingData(true);
    setErroreData('');
    const nuovaIso = new Date(`${editDataApp}T${editOraApp}:00`).toISOString();
    const { error } = await supabase.from('appuntamenti').update({ data_ora: nuovaIso }).eq('id', app.id);
    setSavingData(false);
    if (error) { setErroreData('Data non aggiornata: ' + error.message); return; }
    setApp((prev) => ({ ...prev, data_ora: nuovaIso }));
    setEditingData(false);
  };

  const apriModificaProblema = () => {
    setEditProblema(app.problema || '');
    setErroreProblema('');
    setEditingProblema(true);
  };

  const salvaProblema = async () => {
    if (!editProblema.trim()) { setErroreProblema('Inserisci una descrizione'); return; }
    setSavingProblema(true);
    setErroreProblema('');
    const nuovoProblema = editProblema.trim();
    const { error } = await supabase.from('appuntamenti').update({ problema: nuovoProblema }).eq('id', app.id);
    setSavingProblema(false);
    if (error) { setErroreProblema('Non salvato: ' + error.message); return; }
    setApp((prev) => ({ ...prev, problema: nuovoProblema }));
    setEditingProblema(false);
  };

  // Elimina davvero la riga (non solo "Annullato"): preventivi/fatture/foto/
  // messaggi/foglio lavoro/recensioni collegati sono ON DELETE CASCADE
  // (migrazione 025), quindi la cancellazione e' pulita.
  const eliminaAppuntamento = async () => {
    if (!confirm('Eliminare definitivamente questo appuntamento? Preventivo, fattura, foto e chat collegati verranno eliminati insieme. Non e\' recuperabile.')) return;
    setEliminando(true);
    const { error } = await supabase.from('appuntamenti').delete().eq('id', app.id);
    setEliminando(false);
    if (error) { alert('Eliminazione non riuscita: ' + error.message); return; }
    onBack();
  };

  const apriModificaIntestazione = () => {
    setEditNomeCliente(app.clienti?.nome || '');
    setEditTelCliente(app.clienti?.tel || '');
    setEditTarga(app.veicoli?.targa || '');
    setEditMarca(app.veicoli?.marca || '');
    setEditModello(app.veicoli?.modello || '');
    setErroreIntestazione('');
    setEditingIntestazione(true);
  };

  const salvaIntestazione = async () => {
    if (!editNomeCliente.trim()) { setErroreIntestazione('Il nome è obbligatorio'); return; }
    setSavingIntestazione(true);
    setErroreIntestazione('');

    if (app.cliente_id) {
      const datiCliente = { nome: editNomeCliente.trim(), tel: editTelCliente.trim() };
      const { error } = await supabase.from('clienti').update(datiCliente).eq('id', app.cliente_id);
      if (error) { setSavingIntestazione(false); setErroreIntestazione('Non salvato: ' + error.message); return; }
      setApp((prev) => ({ ...prev, clienti: prev.clienti ? { ...prev.clienti, ...datiCliente } : prev.clienti }));
    }

    if (app.veicolo_id) {
      const datiVeicolo = {
        targa: editTarga.trim().toUpperCase(),
        marca: editMarca.trim() || 'N/D',
        modello: editModello.trim() || 'N/D',
      };
      const { error } = await supabase.from('veicoli').update(datiVeicolo).eq('id', app.veicolo_id);
      if (error) { setSavingIntestazione(false); setErroreIntestazione('Non salvato: ' + error.message); return; }
      setApp((prev) => ({ ...prev, veicoli: prev.veicoli ? { ...prev.veicoli, ...datiVeicolo } : prev.veicoli }));
    }

    setSavingIntestazione(false);
    setEditingIntestazione(false);
  };

  const tabs: { id: Tab; label: string; icon: string; disabled?: boolean }[] = [
    { id: 'accettazione', label: 'Accettaz.', icon: '📝', disabled: !autoInOfficina },
    { id: 'stato', label: 'Stato', icon: '📋' },
    { id: 'preventivo', label: 'Preventivo', icon: '💰' },
    { id: 'foglio', label: 'Lavoro', icon: '🔧' },
    { id: 'foto', label: 'Foto', icon: '📸' },
    { id: 'chat', label: 'Chat', icon: '💬' },
    { id: 'wa', label: 'WhatsApp', icon: '📱' },
    { id: 'ai', label: 'AI', icon: '🤖' },
  ];

  return (
    <div className="p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="p-2 rounded-lg hover:bg-gray-100 cursor-pointer">
          <svg className="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex-1">
          <h2 className="font-bold text-gray-900">
            {app.clienti?.nome}
          </h2>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-xs text-gray-500">
              {app.veicoli?.marca} {app.veicoli?.modello} — {app.veicoli?.targa}
            </p>
            {app.clienti?.tel && (
              <a
                href={`tel:${app.clienti.tel}`}
                className="text-xs text-blue-600 hover:text-blue-800 font-medium whitespace-nowrap"
              >
                📞 {app.clienti.tel}
              </a>
            )}
            {app.veicoli && (
              <button
                onClick={() => setShowStorico(true)}
                className="text-[10px] text-blue-600 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded-lg transition-colors cursor-pointer font-medium whitespace-nowrap"
              >
                Storico veicolo
              </button>
            )}
          </div>
        </div>
        <Badge color={STATO_CONFIG[app.stato].color} bg={STATO_CONFIG[app.stato].bg}>
          {STATO_CONFIG[app.stato].icon} {STATO_CONFIG[app.stato].label}
        </Badge>
        {(app.cliente_id || app.veicolo_id) && (
          <button
            onClick={apriModificaIntestazione}
            className="p-2 rounded-lg hover:bg-blue-50 text-gray-400 hover:text-blue-600 cursor-pointer shrink-0"
            title="Modifica nome, telefono, targa, marca e modello"
          >
            ✏️
          </button>
        )}
        <button
          onClick={eliminaAppuntamento}
          disabled={eliminando}
          className="p-2 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-600 cursor-pointer disabled:opacity-50 shrink-0"
          title="Elimina definitivamente l'appuntamento"
        >
          🗑️
        </button>
      </div>

      {/* Modifica nome/telefono cliente e targa/marca/modello veicolo insieme */}
      {editingIntestazione && (
        <Card className="!p-3 space-y-2">
          <input
            type="text"
            value={editNomeCliente}
            onChange={(e) => setEditNomeCliente(e.target.value)}
            placeholder="Nome e cognome"
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="tel"
            value={editTelCliente}
            onChange={(e) => setEditTelCliente(e.target.value)}
            placeholder="Telefono"
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="text"
            value={editTarga}
            onChange={(e) => setEditTarga(e.target.value.toUpperCase())}
            placeholder="Targa"
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={editMarca}
              onChange={(e) => setEditMarca(e.target.value)}
              placeholder="Marca"
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              type="text"
              value={editModello}
              onChange={(e) => setEditModello(e.target.value)}
              placeholder="Modello"
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {erroreIntestazione && <div className="text-xs text-red-600">{erroreIntestazione}</div>}
          <div className="flex gap-2">
            <button
              onClick={salvaIntestazione}
              disabled={savingIntestazione}
              className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
            >
              {savingIntestazione ? 'Salvataggio...' : 'Salva'}
            </button>
            <button
              onClick={() => setEditingIntestazione(false)}
              disabled={savingIntestazione}
              className="px-3 py-2 rounded-xl border border-gray-200 text-gray-600 text-xs font-semibold hover:bg-gray-50 disabled:opacity-50 cursor-pointer transition-colors"
            >
              Annulla
            </button>
          </div>
        </Card>
      )}

      {/* Dati del proprietario dell'auto: nome/telefono/email/CF/indirizzo,
          non modificabili qui direttamente (sono sul cliente, non
          sull'appuntamento) — porta alla sua scheda completa. */}
      {app.cliente_id && onNavigateToCliente && (
        <button
          onClick={() => onNavigateToCliente(app.cliente_id!)}
          className="w-full flex items-center gap-3 p-3 rounded-xl border-2 border-teal-200 bg-teal-50 hover:bg-teal-100 transition-colors cursor-pointer text-left"
        >
          <span className="text-xl">🪪</span>
          <div className="flex-1">
            <div className="text-sm font-bold text-teal-800">Modifica dati del proprietario</div>
            <div className="text-[11px] text-teal-600">Nome, telefono, email, codice fiscale, scadenze e foto veicolo</div>
          </div>
          <span className="text-teal-400">→</span>
        </button>
      )}

      {/* Data e ora appuntamento — modificabile subito, senza passare dalla controproposta al cliente */}
      <Card className="!p-3">
        {!editingData ? (
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-gray-400 mb-0.5">Data e ora appuntamento</div>
              <div className="text-sm font-semibold text-gray-900">{fmtDataOra(app.data_ora)}</div>
            </div>
            <button
              onClick={apriModificaData}
              className="text-gray-400 hover:text-blue-600 cursor-pointer text-xs px-1 shrink-0"
              title="Modifica data e ora"
            >
              ✏️
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Data</label>
                <DateField
                  value={editDataApp}
                  onChange={setEditDataApp}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Ora</label>
                <input
                  type="time"
                  value={editOraApp}
                  onChange={(e) => setEditOraApp(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            {erroreData && <div className="text-xs text-red-600">{erroreData}</div>}
            <div className="flex gap-2">
              <button
                onClick={salvaData}
                disabled={savingData}
                className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {savingData ? 'Salvataggio...' : 'Salva'}
              </button>
              <button
                onClick={() => setEditingData(false)}
                disabled={savingData}
                className="px-3 py-2 rounded-xl border border-gray-200 text-gray-600 text-xs font-semibold hover:bg-gray-50 disabled:opacity-50 cursor-pointer transition-colors"
              >
                Annulla
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Problem */}
      <Card className="!p-3">
        {!editingProblema ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-gray-400 mb-0.5">Problema</div>
              <button
                onClick={apriModificaProblema}
                className="text-gray-400 hover:text-blue-600 cursor-pointer text-xs px-1 shrink-0"
                title="Modifica descrizione"
              >
                ✏️
              </button>
            </div>
            <div className="text-sm text-gray-700">{app.problema}</div>
            {app.codici_obd && (
              <div className="mt-1">
                <span className="text-[10px] text-gray-400">OBD: </span>
                <span className="text-xs font-mono text-red-600">{app.codici_obd}</span>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-2">
            <div className="flex items-start gap-2">
              <textarea
                value={editProblema}
                onChange={(e) => setEditProblema(e.target.value)}
                rows={3}
                className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <VoiceButton onResult={setEditProblema} />
            </div>
            {erroreProblema && <div className="text-xs text-red-600">{erroreProblema}</div>}
            <div className="flex gap-2">
              <button
                onClick={salvaProblema}
                disabled={savingProblema}
                className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {savingProblema ? 'Salvataggio...' : 'Salva'}
              </button>
              <button
                onClick={() => setEditingProblema(false)}
                disabled={savingProblema}
                className="px-3 py-2 rounded-xl border border-gray-200 text-gray-600 text-xs font-semibold hover:bg-gray-50 disabled:opacity-50 cursor-pointer transition-colors"
              >
                Annulla
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* "Auto arrivata in officina" button — visible only when prenotato */}
      {app.stato === 'prenotato' && (
        <div className="space-y-2">
          <button
            onClick={handleAutoArrivata}
            disabled={arrivando}
            className="w-full p-4 rounded-2xl bg-gradient-to-r from-blue-600 to-blue-700 text-white hover:from-blue-700 hover:to-blue-800 transition-all cursor-pointer disabled:opacity-50 shadow-lg"
          >
            <div className="flex items-center justify-center gap-3">
              <span className="text-2xl">🚗</span>
              <div className="text-left">
                <div className="font-bold text-sm">{arrivando ? 'Registrazione...' : 'Auto arrivata in officina'}</div>
                <div className="text-[11px] text-blue-200">Registra l'ingresso e avvia l'accettazione</div>
              </div>
              <span className="text-xl ml-auto">→</span>
            </div>
          </button>
          {erroreArrivo && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
              {erroreArrivo}
            </div>
          )}
        </div>
      )}

      {/* Indicator: auto in officina */}
      {autoInOfficina && app.stato !== 'pronto' && app.stato !== 'annullato' && (
        <Card className="!p-2 bg-emerald-50 border-emerald-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm">🏭</span>
              <span className="text-xs font-semibold text-emerald-800">Auto in officina</span>
            </div>
            <button
              onClick={async () => {
                if (!confirm('Riportare a "Prenotato"? (annulla ingresso in officina)')) return;
                controlla(await supabase.from('appuntamenti').update({ stato: 'prenotato' }).eq('id', app.id));
              }}
              className="text-[10px] text-amber-700 bg-amber-100 hover:bg-amber-200 px-2 py-1 rounded-lg transition-colors cursor-pointer"
            >
              ↩ Annulla ingresso
            </button>
          </div>
        </Card>
      )}

      {/* Tab navigation */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-xl overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => !t.disabled && setTab(t.id)}
            disabled={t.disabled}
            className={`flex-1 py-2 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
              t.disabled
                ? 'text-gray-300 cursor-not-allowed'
                : tab === t.id
                  ? 'bg-white text-blue-600 shadow-sm cursor-pointer'
                  : 'text-gray-500 hover:text-gray-700 cursor-pointer'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'accettazione' && autoInOfficina && (
        <AccettazioneVeicolo
          appuntamentoId={app.id}
          veicolo={app.veicoli}
          clienteNome={app.clienti?.nome}
        />
      )}
      {tab === 'accettazione' && !autoInOfficina && (
        <Card className="!p-6 text-center">
          <div className="text-4xl mb-3">🔒</div>
          <div className="text-sm font-semibold text-gray-700">Accettazione non disponibile</div>
          <div className="text-xs text-gray-400 mt-1">
            Clicca "Auto arrivata in officina" per avviare l'accettazione
          </div>
        </Card>
      )}
      {tab === 'stato' && <TabStato app={app} />}
      {tab === 'preventivo' && <TabPreventivo appuntamentoId={app.id} appuntamento={app} />}
      {tab === 'foglio' && <TabFoglioLavoro appuntamentoId={app.id} statoAppuntamento={app.stato} veicolo={app.veicoli} veicoloKm={app.veicoli?.km} clienteNome={app.clienti?.nome} clienteTel={app.clienti?.tel} />}
      {tab === 'foto' && <PhotoGallery appuntamentoId={app.id} />}
      {tab === 'chat' && (
        <ChatPanel
          appuntamentoId={app.id}
          senderName={utente?.nome || 'Officina'}
          senderType="officina"
        />
      )}
      {tab === 'wa' && <WhatsAppPanel appuntamento={app} />}
      {tab === 'ai' && <AIDiagnostics appuntamento={app} />}

      {/* Storico veicolo overlay */}
      {showStorico && app.veicoli && (
        <div className="fixed inset-0 bg-white z-50 overflow-y-auto">
          <StoricoVeicolo
            veicolo={app.veicoli}
            clienteNome={app.clienti?.nome || ''}
            onBack={() => setShowStorico(false)}
          />
        </div>
      )}
    </div>
  );
}

// ==================== MODAL PAGAMENTO CONSEGNA ====================
function ModalPagamento({ acconti, onConferma, onAnnulla }: {
  acconti?: Acconto[] | null;
  onConferma: (pagamento: PagamentoInfo) => void;
  onAnnulla: () => void;
}) {
  const totaleAcconti = (acconti || []).reduce((s, a) => s + Number(a.importo), 0);
  const [statoPag, setStatoPag] = useState<PagamentoStato>('pagato');
  // Pre-riempito con quanto gia' incassato in acconto, cosi' chi consegna
  // non deve ricordarselo a mente: parte da li' e aggiunge solo quanto
  // incassa oggi.
  const [importoPagato, setImportoPagato] = useState(totaleAcconti ? String(totaleAcconti) : '');
  const [importoTotale, setImportoTotale] = useState('');
  const [costoRicambi, setCostoRicambi] = useState('');
  const [ricambiSubito, setRicambiSubito] = useState(false);
  const [fornitorePagatoDaCliente, setFornitorePagatoDaCliente] = useState(false);
  const [fornitoreRicambi, setFornitoreRicambi] = useState<'' | 'autoricambi' | 'monti'>('');
  const [note, setNote] = useState('');

  // Il totale serve sempre, anche su "Non pagato": e' il valore del lavoro
  // svolto, da cui dipende il guadagno netto mostrato in Incassi officina —
  // un lavoro consegnato senza incasso resta comunque un lavoro fatto, e
  // senza questo numero il suo margine sparirebbe dalle statistiche. Blocca
  // solo il campo lasciato vuoto per sbaglio: 0 e' un valore legittimo (es.
  // lavoro in garanzia/gratuito), non va impedito.
  const totaleValido = importoTotale.trim() !== '' && !Number.isNaN(parseFloat(importoTotale)) && parseFloat(importoTotale) >= 0;

  const conferma = () => {
    if (!totaleValido) return;
    // "Pagato completo" mostra un solo campo (il totale): l'incassato deve
    // coincidere con quello, altrimenti restava vuoto/a zero e riaprendo la
    // modifica (matita in Cassa) bisognava reinserirlo da capo.
    const importoPagatoFinale = statoPag === 'pagato'
      ? (importoTotale ? parseFloat(importoTotale) : undefined)
      : (importoPagato ? parseFloat(importoPagato) : undefined);
    onConferma({
      stato: statoPag,
      importo_pagato: importoPagatoFinale,
      importo_totale: importoTotale ? parseFloat(importoTotale) : undefined,
      costo_ricambi: costoRicambi ? parseFloat(costoRicambi) : undefined,
      ricambi_pagati_subito: ricambiSubito,
      fornitore_pagato_da_cliente: fornitorePagatoDaCliente,
      fornitore_ricambi: fornitoreRicambi || null,
      data_consegna: new Date().toISOString(),
      note: note.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm space-y-4 p-5 my-8 sm:my-0 animate-fade-in">
        <div className="text-center">
          <div className="text-3xl mb-1">🏁</div>
          <h3 className="text-base font-bold text-gray-900">Consegna auto</h3>
          <p className="text-xs text-gray-500 mt-0.5">Come ha pagato il cliente?</p>
        </div>

        {totaleAcconti > 0 && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
            💛 Ha già versato <strong>{fmtEuro(totaleAcconti)}</strong> in acconto prima d'oggi (vedi Movimenti). Se oggi salda tutto scegli "Pagato completo"; se manca ancora qualcosa scegli "Acconto / parziale" — il campo "Già pagato" parte già da quella cifra.
          </div>
        )}

        {/* Opzioni pagamento */}
        <div className="space-y-2">
          {([
            { v: 'pagato', icon: '✅', label: 'Pagato completo', color: 'emerald' },
            { v: 'acconto', icon: '💛', label: 'Acconto / parziale', color: 'amber' },
            { v: 'non_pagato', icon: '🔴', label: 'Non pagato', color: 'red' },
          ] as const).map(({ v, icon, label, color }) => (
            <button
              key={v}
              onClick={() => setStatoPag(v)}
              className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 transition-all cursor-pointer text-left ${
                statoPag === v
                  ? color === 'emerald' ? 'border-emerald-500 bg-emerald-50'
                    : color === 'amber' ? 'border-amber-400 bg-amber-50'
                    : 'border-red-400 bg-red-50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <span className="text-xl">{icon}</span>
              <span className={`text-sm font-semibold ${statoPag === v ? (color === 'emerald' ? 'text-emerald-800' : color === 'amber' ? 'text-amber-800' : 'text-red-800') : 'text-gray-700'}`}>
                {label}
              </span>
              {statoPag === v && <span className="ml-auto text-blue-500">✓</span>}
            </button>
          ))}
        </div>

        {/* Importo: sempre richiesto, anche per "pagato completo", altrimenti
            il resoconto incassi in Cassa non avrebbe nessun numero da sommare
            proprio per il caso piu' frequente. */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                {statoPag === 'pagato' ? 'Totale incassato (€) *' : statoPag === 'non_pagato' ? 'Valore del lavoro (€) *' : 'Totale da pagare (€) *'}
              </label>
              <input
                type="number"
                value={importoTotale}
                onChange={(e) => setImportoTotale(e.target.value)}
                placeholder="es. 350"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {statoPag === 'non_pagato' && (
                <p className="text-[11px] text-gray-400 mt-1">
                  Serve anche se non incassi nulla ora: e' il valore del lavoro svolto, da cui dipende il guadagno netto in Incassi officina.
                </p>
              )}
            </div>
            {statoPag === 'acconto' && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Già pagato (€)</label>
                <input
                  type="number"
                  value={importoPagato}
                  onChange={(e) => setImportoPagato(e.target.value)}
                  placeholder="es. 100"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Costo ricambi (€, opzionale)</label>
            <input
              type="number"
              value={costoRicambi}
              onChange={(e) => setCostoRicambi(e.target.value)}
              placeholder="es. 80"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="mt-1.5">
              <label className="block text-[11px] text-gray-500 mb-1">Fornitore ricambi (opzionale)</label>
              <select
                value={fornitoreRicambi}
                onChange={(e) => {
                  const v = e.target.value as '' | 'autoricambi' | 'monti';
                  setFornitoreRicambi(v);
                  if (!v) setFornitorePagatoDaCliente(false);
                }}
                className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Non segnato</option>
                <option value="autoricambi">Autoricambi</option>
                <option value="monti">Autodemolizioni Monti</option>
              </select>
            </div>
            <label className="flex items-center gap-2 mt-1.5 text-xs text-gray-500 cursor-pointer">
              <input
                type="checkbox"
                checked={ricambiSubito}
                onChange={(e) => { setRicambiSubito(e.target.checked); if (e.target.checked) setFornitorePagatoDaCliente(false); }}
                className="rounded"
              />
              Pagati subito da me (es. sfascio in contanti) — conta come spesa
            </label>
            {/* Ha senso solo se c'e' un fornitore selezionato: altrimenti non c'e' nessun conto da far scendere. */}
            {fornitoreRicambi && (
              <label className="flex items-center gap-2 mt-1 text-xs text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fornitorePagatoDaCliente}
                  onChange={(e) => { setFornitorePagatoDaCliente(e.target.checked); if (e.target.checked) setRicambiSubito(false); }}
                  className="rounded"
                />
                Il cliente paga {fornitoreRicambi === 'monti' ? 'Monti' : 'Autoricambi'} direttamente — non lo incasso io
              </label>
            )}
          </div>
          {statoPag !== 'pagato' && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Note (opzionale)</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="es. paga resto la settimana prossima"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={onAnnulla}
            className="flex-1 py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-semibold hover:bg-gray-50 cursor-pointer transition-colors"
          >
            Annulla
          </button>
          <button
            onClick={conferma}
            disabled={!totaleValido}
            className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            Conferma consegna
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== MODAL ACCONTO (auto ancora in lavorazione) ====================
function ModalAcconto({ onSalva, onAnnulla }: {
  onSalva: (importo: number, data: string, nota: string) => Promise<{ error: string | null }>;
  onAnnulla: () => void;
}) {
  const [importo, setImporto] = useState('');
  const [data, setData] = useState(new Date().toISOString().slice(0, 10));
  const [nota, setNota] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [errore, setErrore] = useState('');

  const salva = async () => {
    const n = parseFloat((importo || '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) { setErrore('Inserisci un importo valido'); return; }
    setSalvando(true);
    setErrore('');
    const { error } = await onSalva(n, data, nota.trim());
    setSalvando(false);
    if (error) { setErrore('Acconto non salvato: ' + error); return; }
    onAnnulla();
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm space-y-4 p-5 my-8 sm:my-0 animate-fade-in">
        <div className="text-center">
          <div className="text-3xl mb-1">💛</div>
          <h3 className="text-base font-bold text-gray-900">Registra acconto</h3>
          <p className="text-xs text-gray-500 mt-0.5">Quanto ha versato il cliente oggi, mentre l'auto resta in lavorazione?</p>
        </div>

        <div className="space-y-2">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Importo (€)</label>
            <input
              type="number"
              value={importo}
              onChange={(e) => setImporto(e.target.value)}
              placeholder="es. 500"
              autoFocus
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Data</label>
            <input
              type="date"
              value={data}
              onChange={(e) => setData(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Nota (opzionale)</label>
            <input
              type="text"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="es. contanti alla consegna dei ricambi"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <p className="text-[11px] text-gray-400">
            Viene subito segnato come incasso in Cassa &gt; Movimenti (così conta nel resoconto di oggi) e resta visibile su questa scheda finché non consegni l'auto.
          </p>
          {errore && <div className="text-xs text-red-600">{errore}</div>}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={onAnnulla}
            disabled={salvando}
            className="flex-1 py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-semibold hover:bg-gray-50 cursor-pointer transition-colors disabled:opacity-50"
          >
            Annulla
          </button>
          <button
            onClick={salva}
            disabled={salvando}
            className="flex-1 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-bold hover:bg-amber-600 cursor-pointer transition-colors disabled:opacity-50"
          >
            {salvando ? 'Salvataggio...' : 'Salva acconto'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== MODAL RICAMBI ACQUISTATI (auto ancora in lavorazione) ====================
function ModalRicambioAcquistato({ onSalva, onAnnulla }: {
  onSalva: (importo: number, data: string, descrizione: string) => Promise<{ error: string | null }>;
  onAnnulla: () => void;
}) {
  const [importo, setImporto] = useState('');
  const [data, setData] = useState(new Date().toISOString().slice(0, 10));
  const [descrizione, setDescrizione] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [errore, setErrore] = useState('');

  const salva = async () => {
    const n = parseFloat((importo || '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) { setErrore('Inserisci un importo valido'); return; }
    setSalvando(true);
    setErrore('');
    const { error } = await onSalva(n, data, descrizione.trim());
    setSalvando(false);
    if (error) { setErrore('Ricambi non salvati: ' + error); return; }
    onAnnulla();
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm space-y-4 p-5 my-8 sm:my-0 animate-fade-in">
        <div className="text-center">
          <div className="text-3xl mb-1">🔧</div>
          <h3 className="text-base font-bold text-gray-900">Ricambi acquistati</h3>
          <p className="text-xs text-gray-500 mt-0.5">Quanto hai speso oggi per i ricambi di questo mezzo?</p>
        </div>

        <div className="space-y-2">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Importo (€)</label>
            <input
              type="number"
              value={importo}
              onChange={(e) => setImporto(e.target.value)}
              placeholder="es. 150"
              autoFocus
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Data</label>
            <input
              type="date"
              value={data}
              onChange={(e) => setData(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Cosa hai comprato (opzionale)</label>
            <input
              type="text"
              value={descrizione}
              onChange={(e) => setDescrizione(e.target.value)}
              placeholder="es. pastiglie freni"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <p className="text-[11px] text-gray-400">
            Viene subito segnato come spesa in Cassa &gt; Movimenti (così conta nel resoconto di oggi) e resta visibile su questa scheda come spesa sul mezzo.
          </p>
          {errore && <div className="text-xs text-red-600">{errore}</div>}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={onAnnulla}
            disabled={salvando}
            className="flex-1 py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-semibold hover:bg-gray-50 cursor-pointer transition-colors disabled:opacity-50"
          >
            Annulla
          </button>
          <button
            onClick={salva}
            disabled={salvando}
            className="flex-1 py-2.5 rounded-xl bg-orange-500 text-white text-sm font-bold hover:bg-orange-600 cursor-pointer transition-colors disabled:opacity-50"
          >
            {salvando ? 'Salvataggio...' : 'Salva spesa'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== TAB STATO ====================
function TabStato({ app }: { app: Appuntamento }) {
  const { officina, utente } = useAuthStore();
  // Costi d'acquisto dei ricambi: non per l'operaio.
  const vedeCosti = utente?.ruolo !== 'operaio';
  const [updating, setUpdating] = useState(false);
  const [showProposta, setShowProposta] = useState(false);
  const [propostaData, setPropostaData] = useState('');
  const [propostaOra, setPropostaOra] = useState('09:00');
  const [propostaNota, setPropostaNota] = useState('');
  const [showConsegnaModal, setShowConsegnaModal] = useState(false);
  const [showAccontoModal, setShowAccontoModal] = useState(false);
  const [showRicambioModal, setShowRicambioModal] = useState(false);
  const [erroreAzione, setErroreAzione] = useState('');
  // Stesso editor di pagamento gia' usato in Cassa/Incassi officina: da qui
  // si puo' aggiornare acconto/totale/ricambi anche subito dopo aver
  // cliccato un avviso "da incassare" sulla Home, senza dover passare da
  // Cassa per trovare di nuovo quella stessa consegna.
  const editorPagamento = usePagamentoEditor();
  // Stesso editor di acconti gia' usato in Cassa (Movimenti): un acconto
  // modificato/eliminato da qui o da li' e' la stessa identica cosa.
  const editorAcconto = useAccontoEditor();
  // Modifica inline di un ricambio acquistato gia' registrato (indice nella
  // lista; null = nessuno in modifica).
  const [editingRicambioIdx, setEditingRicambioIdx] = useState<number | null>(null);
  const [editRicambioImporto, setEditRicambioImporto] = useState('');
  const [editRicambioData, setEditRicambioData] = useState('');
  const [editRicambioDescrizione, setEditRicambioDescrizione] = useState('');
  const [salvandoRicambio, setSalvandoRicambio] = useState(false);

  // Auto-send email on status change
  const notificaCliente = (nuovoStato: string) => {
    const email = app.clienti?.email;
    if (!email) return;
    const veicolo = app.veicoli ? `${app.veicoli.marca} ${app.veicoli.modello}` : '';
    sendStatusUpdate(email, {
      clienteNome: app.clienti?.nome || 'Cliente',
      veicolo,
      nuovoStato,
      officinaNome: officina?.nome || 'OfficinAI',
    }).catch(() => {}); // Fire and forget
  };

  const cambiaStato = async (nuovoStato: string, pagamento?: PagamentoInfo) => {
    setUpdating(true);
    setErroreAzione('');
    const update: Record<string, unknown> = { stato: nuovoStato };
    if (pagamento) update.pagamento = pagamento;
    const { error: statoErr } = await supabase
      .from('appuntamenti')
      .update(update)
      .eq('id', app.id);
    setUpdating(false);
    // Il cliente non va avvisato di un cambio di stato che non e' avvenuto.
    if (statoErr) {
      setErroreAzione('Stato non aggiornato: ' + statoErr.message);
      return;
    }
    notificaCliente(nuovoStato);
  };

  const handleConsegna = () => {
    setShowConsegnaModal(true);
  };

  const confermaConsegna = async (pagamento: PagamentoInfo) => {
    setShowConsegnaModal(false);
    await cambiaStato('consegnato', pagamento);
  };

  // Acconto preso mentre l'auto e' ancora in lavorazione: crea subito un
  // movimento in Cassa datato oggi (cosi' conta nel resoconto del giorno
  // giusto, non in quello della consegna finale) e lo registra anche
  // sull'appuntamento, cosi' resta un promemoria visibile riaprendo la
  // scheda tra un mese.
  const registraAcconto = async (importo: number, data: string, nota: string) => {
    if (!officina?.id) return { error: 'Officina non trovata' };
    const clienteNome = app.clienti?.nome || 'Cliente';
    const targa = app.veicoli?.targa ? ` — ${app.veicoli.targa}` : '';
    const { data: movimento, error: movErr } = await supabase
      .from('movimenti')
      .insert({
        officina_id: officina.id,
        tipo: 'incasso_extra',
        importo,
        descrizione: `Acconto — ${clienteNome}${targa}`,
        metodo_pagamento: 'contanti',
        data,
        dipendente_id: null,
        created_by: utente?.id || null,
        note: nota || null,
        spese_lavorazione: null,
      })
      .select()
      .single();
    if (movErr || !movimento) return { error: movErr?.message || 'Movimento non salvato' };

    const nuovoAcconto: Acconto = { data_acconto: data, importo, movimento_id: movimento.id, nota: nota || undefined };
    const { error: appErr } = await supabase
      .from('appuntamenti')
      .update({ acconti: [...(app.acconti || []), nuovoAcconto] })
      .eq('id', app.id);
    if (appErr) return { error: appErr.message };
    return { error: null };
  };

  // Ricambi comprati mentre l'auto e' ancora in lavorazione: stesso
  // meccanismo dell'acconto ma al contrario (una spesa, non un incasso).
  // Crea subito un movimento "spesa_officina" datato al giorno vero
  // dell'acquisto e lo registra sull'appuntamento come promemoria di cosa
  // e' stato preso per quel mezzo.
  const registraRicambioAcquistato = async (importo: number, data: string, descrizione: string) => {
    if (!officina?.id) return { error: 'Officina non trovata' };
    const clienteNome = app.clienti?.nome || 'Cliente';
    const targa = app.veicoli?.targa ? ` — ${app.veicoli.targa}` : '';
    const { data: movimento, error: movErr } = await supabase
      .from('movimenti')
      .insert({
        officina_id: officina.id,
        tipo: 'spesa_officina',
        importo,
        descrizione: `Ricambi — ${clienteNome}${targa}${descrizione ? ` (${descrizione})` : ''}`,
        metodo_pagamento: 'contanti',
        data,
        dipendente_id: null,
        created_by: utente?.id || null,
        note: null,
        spese_lavorazione: null,
      })
      .select()
      .single();
    if (movErr || !movimento) return { error: movErr?.message || 'Movimento non salvato' };

    const nuovoRicambio: RicambioAcquistato = { data_acquisto: data, importo, descrizione: descrizione || undefined, movimento_id: movimento.id };
    const { error: appErr } = await supabase
      .from('appuntamenti')
      .update({ ricambi_acquistati: [...(app.ricambi_acquistati || []), nuovoRicambio] })
      .eq('id', app.id);
    if (appErr) return { error: appErr.message };
    return { error: null };
  };

  // Stesso meccanismo per un ricambio acquistato: tiene allineato il
  // movimento "spesa_officina" collegato.
  const modificaRicambioAcquistato = async (i: number, importo: number, data: string, descrizione: string) => {
    const ricambi = [...(app.ricambi_acquistati || [])];
    const esistente = ricambi[i];
    if (!esistente) return { error: 'Ricambio non trovato' };
    if (esistente.movimento_id) {
      const clienteNome = app.clienti?.nome || 'Cliente';
      const targa = app.veicoli?.targa ? ` — ${app.veicoli.targa}` : '';
      const { error } = await supabase.from('movimenti').update({
        importo, data,
        descrizione: `Ricambi — ${clienteNome}${targa}${descrizione ? ` (${descrizione})` : ''}`,
      }).eq('id', esistente.movimento_id);
      if (error) return { error: error.message };
    }
    ricambi[i] = { ...esistente, importo, data_acquisto: data, descrizione: descrizione || undefined };
    const { error: appErr } = await supabase.from('appuntamenti').update({ ricambi_acquistati: ricambi }).eq('id', app.id);
    if (appErr) return { error: appErr.message };
    return { error: null };
  };

  const eliminaRicambioAcquistato = async (i: number) => {
    const ricambi = [...(app.ricambi_acquistati || [])];
    const esistente = ricambi[i];
    if (!esistente || !confirm('Eliminare questo ricambio? Verra\' tolto anche il movimento in Cassa collegato.')) return;
    if (esistente.movimento_id) {
      const { error } = await supabase.from('movimenti').delete().eq('id', esistente.movimento_id);
      if (error) { alert('Ricambio non eliminato: ' + error.message); return; }
    }
    ricambi.splice(i, 1);
    const { error: appErr } = await supabase.from('appuntamenti').update({ ricambi_acquistati: ricambi }).eq('id', app.id);
    if (appErr) { alert('Ricambio non eliminato: ' + appErr.message); return; }
  };

  const apriModificaRicambio = (i: number) => {
    const r = app.ricambi_acquistati![i];
    setEditingRicambioIdx(i);
    setEditRicambioImporto(String(r.importo));
    setEditRicambioData(r.data_acquisto);
    setEditRicambioDescrizione(r.descrizione || '');
  };

  const salvaModificaRicambio = async (i: number) => {
    const importo = parseFloat((editRicambioImporto || '').replace(',', '.'));
    if (!Number.isFinite(importo) || importo <= 0) return;
    setSalvandoRicambio(true);
    const { error } = await modificaRicambioAcquistato(i, importo, editRicambioData, editRicambioDescrizione.trim());
    setSalvandoRicambio(false);
    if (error) { alert('Ricambio non salvato: ' + error); return; }
    setEditingRicambioIdx(null);
  };

  const notifyClienteInApp = async (titolo: string, messaggio: string) => {
    if (!app.cliente_id || !officina?.id) return;
    try {
      controlla(await supabase.from('notifiche').insert({
        officina_id: officina.id,
        cliente_id: app.cliente_id,
        tipo: 'appuntamento',
        titolo,
        messaggio,
        link_tipo: 'appuntamento',
        link_id: app.id,
      }));
    } catch {
      // notifiche table may not yet support cliente_id — ignore
    }
  };

  const openWhatsApp = (testo: string) => {
    const tel = app.clienti?.tel;
    if (!tel) return;
    const url = `https://wa.me/${toWhatsAppNumber(tel)}?text=${encodeURIComponent(testo)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const accettaRichiesta = async (conWhatsapp = false) => {
    setUpdating(true);
    controlla(await supabase
      .from('appuntamenti')
      .update({ stato: 'prenotato' })
      .eq('id', app.id));

    const d = parseISO(app.data_ora);
    const dataFmt = format(d, 'dd/MM/yyyy', { locale: itLocale });
    const oraFmt = format(d, 'HH:mm');
    const clienteNome = app.clienti?.nome || 'Cliente';
    const veicoloStr = app.veicoli ? `${app.veicoli.marca} ${app.veicoli.modello}` : '';
    const officinaNome = officina?.nome || 'OfficinAI';

    // Send confirmation email
    const email = app.clienti?.email;
    if (email) {
      sendAppointmentConfirmation(email, {
        clienteNome,
        data: dataFmt,
        ora: oraFmt,
        officinaNome,
        veicolo: veicoloStr || undefined,
      }).catch(() => {});
    }

    // In-app notification for the cliente
    notifyClienteInApp(
      'Appuntamento confermato',
      `Il tuo appuntamento per ${veicoloStr || 'il veicolo'} del ${dataFmt} alle ${oraFmt} è stato confermato.`
    );

    // Optional WhatsApp message
    if (conWhatsapp) {
      const testo = `Buongiorno ${clienteNome}, il suo appuntamento per ${veicoloStr || 'il veicolo'} del ${dataFmt} alle ore ${oraFmt} è stato CONFERMATO. L'aspettiamo! — ${officinaNome}`;
      openWhatsApp(testo);
    }

    setUpdating(false);
  };

  const inviaControproposta = async (conWhatsapp = false) => {
    if (!propostaData) return;
    setUpdating(true);
    setErroreAzione('');
    const nuovaDataIso = new Date(`${propostaData}T${propostaOra}:00`).toISOString();
    const { error: propErr } = await supabase
      .from('appuntamenti')
      .update({
        data_proposta: nuovaDataIso,
        nota_officina: propostaNota.trim() || null,
      })
      .eq('id', app.id);
    // Senza questo controllo il cliente riceveva email e WhatsApp con una
    // data che in realta' non era stata registrata.
    if (propErr) {
      setUpdating(false);
      setErroreAzione('Proposta non salvata: ' + propErr.message);
      return;
    }

    const d = parseISO(nuovaDataIso);
    const dataFmt = format(d, 'dd/MM/yyyy', { locale: itLocale });
    const oraFmt = format(d, 'HH:mm');
    const clienteNome = app.clienti?.nome || 'Cliente';
    const veicoloStr = app.veicoli ? `${app.veicoli.marca} ${app.veicoli.modello}` : '';
    const officinaNome = officina?.nome || 'OfficinAI';
    const nota = propostaNota.trim();

    // Email
    const email = app.clienti?.email;
    if (email) {
      sendProposalChange(email, {
        clienteNome,
        data: dataFmt,
        ora: oraFmt,
        officinaNome,
        veicolo: veicoloStr || undefined,
        nota: nota || undefined,
      }).catch(() => {});
    }

    // In-app notification
    notifyClienteInApp(
      'Nuova data proposta',
      `L'officina propone di spostare l'appuntamento al ${dataFmt} alle ${oraFmt}.${nota ? ` Nota: ${nota}` : ''}`
    );

    // Optional WhatsApp message
    if (conWhatsapp) {
      const testo = `Buongiorno ${clienteNome}, le proponiamo una nuova data per il suo appuntamento${veicoloStr ? ` (${veicoloStr})` : ''}: ${dataFmt} alle ore ${oraFmt}.${nota ? `\n\n${nota}` : ''}\n\nAccede all'app per confermare o contattarci. — ${officinaNome}`;
      openWhatsApp(testo);
    }

    setUpdating(false);
    setShowProposta(false);
  };

  const today = new Date().toISOString().slice(0, 10);

  const orari = [
    '08:00', '08:30', '09:00', '09:30', '10:00', '10:30',
    '11:00', '11:30', '14:00', '14:30', '15:00', '15:30',
    '16:00', '16:30', '17:00', '17:30',
  ];

  // Show request approval UI when stato is 'richiesta'
  const bannerErrore = erroreAzione ? (
    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium">
      ⚠️ {erroreAzione}
    </div>
  ) : null;

  if (app.stato === 'richiesta') {
    return (
      <div className="space-y-3">
        {bannerErrore}
        <Card className="!p-4 bg-purple-50 border-purple-200">
          <div className="text-sm font-semibold text-purple-900 mb-1">🔔 Richiesta di prenotazione</div>
          <div className="text-xs text-purple-700">
            Il cliente richiede un appuntamento per il <strong>{fmtDataOra(app.data_ora)}</strong>
          </div>
          <div className="text-xs text-gray-600 mt-1">
            Problema: {app.problema}
          </div>
        </Card>

        <div className="flex gap-2">
          <button
            onClick={() => accettaRichiesta(false)}
            disabled={updating}
            className="flex-1 py-3 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            ✓ Accetta prenotazione
          </button>
          <button
            onClick={() => setShowProposta(!showProposta)}
            className="flex-1 py-3 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors cursor-pointer"
          >
            📅 Proponi altra data
          </button>
        </div>

        {app.clienti?.tel && (
          <button
            onClick={() => accettaRichiesta(true)}
            disabled={updating}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <span>📱</span> Accetta e avvisa il cliente via WhatsApp
          </button>
        )}

        {showProposta && (
          <Card className="!p-4 space-y-3">
            <div className="text-sm font-medium text-gray-900">Proponi data alternativa</div>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Data</label>
              <DateField
                value={propostaData}
                onChange={setPropostaData}
                min={today}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Orario</label>
              <div className="grid grid-cols-4 gap-1.5">
                {orari.map((o) => (
                  <button
                    key={o}
                    onClick={() => setPropostaOra(o)}
                    className={`py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      propostaOra === o
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Nota (opzionale)</label>
              <div className="flex items-start gap-2">
                <textarea
                  value={propostaNota}
                  onChange={(e) => setPropostaNota(e.target.value)}
                  placeholder="Es: Il tecnico è disponibile solo nel pomeriggio..."
                  className="flex-1 px-3 py-2 rounded-lg border border-gray-300 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows={2}
                />
                <VoiceButton onResult={setPropostaNota} />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                onClick={() => inviaControproposta(false)}
                disabled={!propostaData || updating}
                className="w-full py-2.5 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors cursor-pointer disabled:opacity-50"
              >
                Invia proposta al cliente
              </button>
              {app.clienti?.tel && (
                <button
                  onClick={() => inviaControproposta(true)}
                  disabled={!propostaData || updating}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span>📱</span> Invia proposta + WhatsApp
                </button>
              )}
            </div>
          </Card>
        )}
      </div>
    );
  }

  const annullaAppuntamento = async () => {
    if (!confirm('Sei sicuro di voler annullare questo appuntamento?')) return;
    setUpdating(true);
    controlla(await supabase
      .from('appuntamenti')
      .update({ stato: 'annullato' })
      .eq('id', app.id));
    setUpdating(false);
  };

  const riportaAPrenotato = async () => {
    if (!confirm('Riportare l\'appuntamento a "Prenotato"?')) return;
    setUpdating(true);
    controlla(await supabase
      .from('appuntamenti')
      .update({ stato: 'prenotato' })
      .eq('id', app.id));
    setUpdating(false);
  };

  // Annullato view
  if (app.stato === 'annullato') {
    return (
      <div className="space-y-3">
        <Card className="!p-4 bg-gray-50 border-gray-300 text-center">
          <div className="text-3xl mb-2">🚫</div>
          <div className="text-sm font-bold text-gray-700">Appuntamento annullato</div>
        </Card>
        <button
          onClick={() => cambiaStato('prenotato')}
          disabled={updating}
          className="w-full py-3 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50"
        >
          ↩ Ripristina appuntamento
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {bannerErrore}
      {showConsegnaModal && (
        <ModalPagamento
          acconti={app.acconti}
          onConferma={confermaConsegna}
          onAnnulla={() => setShowConsegnaModal(false)}
        />
      )}

      {showAccontoModal && (
        <ModalAcconto
          onSalva={registraAcconto}
          onAnnulla={() => setShowAccontoModal(false)}
        />
      )}

      {showRicambioModal && (
        <ModalRicambioAcquistato
          onSalva={registraRicambioAcquistato}
          onAnnulla={() => setShowRicambioModal(false)}
        />
      )}

      {/* Promemoria acconti ricevuti prima della consegna finale */}
      {app.acconti && app.acconti.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border-2 border-amber-200 mb-2">
          <div className="text-sm font-bold text-amber-800">
            💛 Acconti ricevuti: {fmtEuro(app.acconti.reduce((s, a) => s + Number(a.importo), 0))}
          </div>
          <div className="text-xs text-amber-700 mt-0.5 space-y-1">
            {app.acconti.map((a, i) =>
              editorAcconto.editingKey === editorAcconto.chiave(app, i) ? (
                <AccontoEditFields key={i} editor={editorAcconto} appuntamento={app} index={i} />
              ) : (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span>
                    {fmtEuro(a.importo)} il {format(parseISO(a.data_acconto), 'dd/MM/yy', { locale: itLocale })}
                    {a.nota ? ` — ${a.nota}` : ''}
                  </span>
                  <span className="flex gap-1 shrink-0">
                    <button onClick={() => editorAcconto.apri(app, i)} className="cursor-pointer hover:opacity-70" title="Modifica">✏️</button>
                    <button onClick={() => editorAcconto.elimina(app, i)} className="cursor-pointer hover:opacity-70" title="Elimina">🗑️</button>
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Promemoria ricambi comprati per questo mezzo prima della consegna finale */}
      {vedeCosti && app.ricambi_acquistati && app.ricambi_acquistati.length > 0 && (
        <div className="p-3 rounded-xl bg-orange-50 border-2 border-orange-200 mb-2">
          <div className="text-sm font-bold text-orange-800">
            🔧 Ricambi acquistati: {fmtEuro(app.ricambi_acquistati.reduce((s, r) => s + Number(r.importo), 0))}
          </div>
          <div className="text-xs text-orange-700 mt-0.5 space-y-1">
            {app.ricambi_acquistati.map((r, i) =>
              editingRicambioIdx === i ? (
                <div key={i} className="bg-white rounded-lg p-2 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number" step="0.01" min={0} value={editRicambioImporto}
                      onChange={(e) => setEditRicambioImporto(e.target.value)}
                      className="flex-1 text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                    <input
                      type="date" value={editRicambioData}
                      onChange={(e) => setEditRicambioData(e.target.value)}
                      className="flex-1 text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                  <input
                    type="text" placeholder="Descrizione (opzionale)" value={editRicambioDescrizione}
                    onChange={(e) => setEditRicambioDescrizione(e.target.value)}
                    className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                  <div className="flex gap-1.5">
                    <button onClick={() => salvaModificaRicambio(i)} disabled={salvandoRicambio} className="flex-1 py-1 rounded-lg bg-orange-600 text-white text-[11px] font-semibold hover:bg-orange-700 disabled:opacity-50 cursor-pointer">
                      {salvandoRicambio ? 'Salvataggio...' : 'Salva'}
                    </button>
                    <button onClick={() => setEditingRicambioIdx(null)} disabled={salvandoRicambio} className="px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 text-[11px] font-semibold hover:bg-gray-50 cursor-pointer">
                      Annulla
                    </button>
                  </div>
                </div>
              ) : (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span>
                    {fmtEuro(r.importo)} il {format(parseISO(r.data_acquisto), 'dd/MM/yy', { locale: itLocale })}
                    {r.descrizione ? ` — ${r.descrizione}` : ''}
                  </span>
                  <span className="flex gap-1 shrink-0">
                    <button onClick={() => apriModificaRicambio(i)} className="cursor-pointer hover:opacity-70" title="Modifica">✏️</button>
                    <button onClick={() => eliminaRicambioAcquistato(i)} className="cursor-pointer hover:opacity-70" title="Elimina">🗑️</button>
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Registra acconto / ricambi acquistati — solo prima della consegna finale */}
      {app.stato !== 'consegnato' && (
        <div className="flex gap-2 mb-2">
          <button
            onClick={() => setShowAccontoModal(true)}
            disabled={updating}
            className="flex-1 py-2.5 rounded-xl border-2 border-amber-300 bg-amber-50 text-amber-800 text-sm font-semibold hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            💛 Registra acconto
          </button>
{vedeCosti && (
          <button
            onClick={() => setShowRicambioModal(true)}
            disabled={updating}
            className="flex-1 py-2.5 rounded-xl border-2 border-orange-300 bg-orange-50 text-orange-800 text-sm font-semibold hover:bg-orange-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            🔧 Ricambi acquistati
          </button>
          )}
        </div>
      )}

      {/* Pagamento info — se già consegnato */}
      {app.stato === 'consegnato' && app.pagamento && (
        <div className={`p-3 rounded-xl border-2 mb-2 ${
          app.pagamento.stato === 'pagato' ? 'bg-emerald-50 border-emerald-300' :
          app.pagamento.stato === 'acconto' ? 'bg-amber-50 border-amber-300' :
          'bg-red-50 border-red-300'
        }`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-lg">
                {app.pagamento.stato === 'pagato' ? '✅' : app.pagamento.stato === 'acconto' ? '💛' : '🔴'}
              </span>
              <div>
                <div className={`text-sm font-bold ${
                  app.pagamento.stato === 'pagato' ? 'text-emerald-800' :
                  app.pagamento.stato === 'acconto' ? 'text-amber-800' : 'text-red-800'
                }`}>
                  {app.pagamento.stato === 'pagato' ? 'Pagato completo' :
                   app.pagamento.stato === 'acconto' ? 'Pagato parzialmente' : 'Non pagato'}
                </div>
                {app.pagamento.importo_totale != null && (
                  <div className="text-xs text-gray-600">
                    Totale: €{app.pagamento.importo_totale.toFixed(2)}
                    {app.pagamento.stato === 'acconto' && app.pagamento.importo_pagato != null && (
                      <> — Acconto: €{app.pagamento.importo_pagato.toFixed(2)}
                        {restoDaIncassare(app) > 0 && (
                          <> — <span className="font-semibold text-red-600">Resto: €{restoDaIncassare(app).toFixed(2)}</span></>
                        )}
                      </>
                    )}
                  </div>
                )}
                {app.pagamento.note && <div className="text-xs text-gray-500 mt-0.5">{app.pagamento.note}</div>}
              </div>
            </div>
            {editorPagamento.editingId !== app.id && (
              <button
                onClick={() => editorPagamento.apri(app)}
                className="text-gray-400 hover:text-emerald-600 cursor-pointer shrink-0 px-1"
                title="Modifica acconto e costo ricambi"
              >
                ✏️
              </button>
            )}
          </div>
          {editorPagamento.editingId === app.id && <PagamentoEditFields editor={editorPagamento} appuntamento={app} />}
        </div>
      )}

      <p className="text-xs text-gray-500 mb-1">Cambia stato:</p>
      {STATI_ORDINE.filter(s => s !== 'richiesta').map((stato) => {
        const cfg = STATO_CONFIG[stato];
        const isActive = app.stato === stato;
        return (
          <button
            key={stato}
            onClick={() => !isActive && (stato === 'consegnato' ? handleConsegna() : cambiaStato(stato))}
            disabled={updating}
            className={`w-full text-left p-3 rounded-xl border-2 transition-all cursor-pointer ${
              isActive
                ? 'border-blue-500 bg-blue-50'
                : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
            }`}
          >
            <div className="flex items-center gap-2">
              <span>{cfg.icon}</span>
              <span className={`text-sm font-medium ${isActive ? 'text-blue-700' : 'text-gray-700'}`}>
                {cfg.label}
              </span>
              {isActive && (
                <span className="ml-auto text-blue-500">
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                </span>
              )}
            </div>
          </button>
        );
      })}

      {/* Undo / Back actions */}
      <div className="pt-3 border-t border-gray-200 space-y-2">
        {/* Riporta a prenotato (undo "auto in officina") */}
        {(app.stato === 'in_diagnosi' || app.stato === 'in_lavorazione') && (
          <button
            onClick={riportaAPrenotato}
            disabled={updating}
            className="w-full py-2.5 rounded-xl border-2 border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            ↩ Riporta a Prenotato (annulla ingresso)
          </button>
        )}

        {/* Annulla appuntamento — sempre disponibile tranne se già pronto */}
        {app.stato !== 'pronto' && (
          <button
            onClick={annullaAppuntamento}
            disabled={updating}
            className="w-full py-2.5 rounded-xl border-2 border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            🚫 Annulla appuntamento
          </button>
        )}
      </div>
    </div>
  );
}

// ==================== TAB PREVENTIVO ====================
function TabPreventivo({ appuntamentoId, appuntamento }: { appuntamentoId: string; appuntamento: Appuntamento }) {
  const { officina } = useAuthStore();
  const [preventivo, setPreventivo] = useState<Preventivo | null>(null);
  const [righe, setRighe] = useState<PreventivoRiga[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [inviandoPdf, setInviandoPdf] = useState(false);
  // Tariffario: stesso catalogo di voci preimpostate (tagliando, freni...)
  // del builder preventivi standalone, cosi' anche qui non si parte sempre
  // da zero. Il veicolo e' gia' noto (quello dell'appuntamento), quindi la
  // tariffa oraria si calcola da subito, senza dover cercare una targa.
  const [categoriaAperta, setCategoriaAperta] = useState<string | null>(null);
  const segmento = appuntamento.veicoli ? getSegmentoVeicolo(appuntamento.veicoli) : 'media';
  const prezzoOra = PREZZO_ORA[segmento] || 45;
  const tariffario = useMemo(() => buildTariffario(prezzoOra), [prezzoOra]);
  const tariffarioPerCategoria = useMemo(() => {
    const map: Record<string, VoceTariffario[]> = {};
    tariffario.forEach((v) => {
      if (!map[v.categoria]) map[v.categoria] = [];
      map[v.categoria].push(v);
    });
    return map;
  }, [tariffario]);

  useEffect(() => {
    const fetch = async () => {
      const { data } = await supabase
        .from('preventivi')
        .select('*')
        .eq('appuntamento_id', appuntamentoId)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (data) {
        setPreventivo(data);
        setRighe(data.righe || []);
      }
      setLoading(false);
    };
    fetch();
  }, [appuntamentoId]);

  const addRiga = (tipo: 'manodopera' | 'ricambio') => {
    setRighe([...righe, { tipo, desc: '', qta: 1, prezzo: 0 }]);
  };

  // Aggiunge una voce del tariffario (manodopera + i suoi ricambi, prezzo
  // medio tra min e max): stessa logica del builder preventivi standalone.
  const addVoce = (voce: VoceTariffario) => {
    const nuoveRighe: PreventivoRiga[] = [];
    const costoMano = Math.round(voce.manodopera.ore * voce.manodopera.prezzoOra * 100) / 100;
    nuoveRighe.push({ tipo: 'manodopera', desc: voce.nome, qta: 1, prezzo: costoMano });
    voce.ricambi.forEach((r) => {
      const prezzoMedio = Math.round(((r.prezzoMin + r.prezzoMax) / 2) * 100) / 100;
      nuoveRighe.push({ tipo: 'ricambio', desc: r.nome, qta: 1, prezzo: prezzoMedio });
    });
    setRighe((prev) => [...prev, ...nuoveRighe]);
  };

  const updateRiga = (i: number, field: string, value: any) => {
    const updated = [...righe];
    (updated[i] as any)[field] = value;
    setRighe(updated);
  };

  const removeRiga = (i: number) => {
    if (!confirm('Eliminare questa riga?')) return;
    setRighe(righe.filter((_, idx) => idx !== i));
  };

  // Il preventivo non calcola l'IVA: e' solo un importo indicativo, l'IVA
  // si applica in fattura quando il lavoro viene davvero fatturato.
  const subtotale = righe.reduce((sum, r) => sum + r.qta * r.prezzo, 0);
  const totale = subtotale;

  const salva = async (stato: 'bozza' | 'inviato' = 'bozza') => {
    setSaving(true);
    const payload = {
      appuntamento_id: appuntamentoId,
      righe,
      subtotale,
      sconto: 0,
      iva: 0,
      totale,
      stato,
    };

    if (preventivo) {
      controlla(await supabase.from('preventivi').update(payload).eq('id', preventivo.id));
    } else {
      const { data } = await supabase.from('preventivi').insert(payload).select().single();
      if (data) setPreventivo(data);
    }
    setSaving(false);
  };

  // "Invia al cliente" prima segnava solo lo stato come "Inviato" nel
  // database, senza mandare davvero nulla: il preventivo compariva
  // "Inviato" in elenco ma il cliente non riceveva niente. Ora apre
  // davvero WhatsApp o l'email con il preventivo pronto da spedire, e
  // solo dopo segna lo stato.
  const cliente = appuntamento.clienti;
  const veicolo = appuntamento.veicoli;
  const descrizioneVeicolo = [veicolo?.marca, veicolo?.modello].filter(Boolean).join(' ') + (veicolo?.targa ? ` (${veicolo.targa})` : '');
  const dettaglioRighe = righe.map((r) => `- ${r.desc}: ${fmtEuro(r.qta * r.prezzo)}`).join('\n');

  const inviaWhatsApp = async () => {
    await salva('inviato');
    const testo = encodeURIComponent(
      `Gentile ${cliente?.nome || 'Cliente'}, da ${officina?.nome || 'Officina'} le inviamo il preventivo per il suo veicolo ${descrizioneVeicolo}.\n\n${dettaglioRighe}\n\nTotale: ${fmtEuro(totale)}\n\n${officina?.nome || 'Officina'}${officina?.tel ? ` — Tel: ${officina.tel}` : ''}`
    );
    window.open(`https://wa.me/${toWhatsAppNumber(cliente?.tel || '')}?text=${testo}`, '_blank');
  };

  const inviaEmail = async () => {
    await salva('inviato');
    const oggetto = encodeURIComponent(`Preventivo ${descrizioneVeicolo} — ${officina?.nome || 'Officina'}`);
    const corpo = encodeURIComponent(
      `Gentile ${cliente?.nome || 'Cliente'},\n\nLe inviamo il preventivo per il suo veicolo ${descrizioneVeicolo}.\n\n${dettaglioRighe}\n\nTotale: ${fmtEuro(totale)}\n\nCordiali saluti,\n${officina?.nome || 'Officina'}${officina?.tel ? `\nTel: ${officina.tel}` : ''}`
    );
    window.open(`mailto:${cliente?.email || ''}?subject=${oggetto}&body=${corpo}`, '_blank');
  };

  // Genera il PDF vero e lo passa alla condivisione nativa del telefono
  // (WhatsApp, Gmail, Mail...): l'utente scieglie l'app e il file arriva
  // allegato davvero, non solo un link o un testo.
  const inviaPdf = async () => {
    setInviandoPdf(true);
    try {
      await salva('inviato');
      const blob = await buildPreventivoPdfBlob(
        appuntamento,
        { id: preventivo?.id || '', appuntamento_id: appuntamentoId, righe, subtotale, sconto: 0, iva: 0, totale, stato: 'inviato' },
        officina
      );
      const nome = `Preventivo-${(cliente?.nome || 'cliente').replace(/[^\w-]+/g, '_')}.pdf`;
      const file = new File([blob], nome, { type: 'application/pdf' });
      const nav = navigator as Navigator & {
        canShare?: (d: { files?: File[] }) => boolean;
        share?: (d: { files?: File[]; title?: string }) => Promise<void>;
      };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], title: 'Preventivo' });
      } else {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = nome;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        alert('Generazione PDF non riuscita');
      }
    } finally {
      setInviandoPdf(false);
    }
  };

  if (loading) return <div className="text-center py-4 text-sm text-gray-400">Caricamento...</div>;

  return (
    <div className="space-y-3">
      {/* Status */}
      {preventivo && (
        <Badge
          color={preventivo.stato === 'accettato' ? '#065f46' : preventivo.stato === 'rifiutato' ? '#991b1b' : '#1e40af'}
          bg={preventivo.stato === 'accettato' ? '#d1fae5' : preventivo.stato === 'rifiutato' ? '#fee2e2' : '#dbeafe'}
        >
          Preventivo: {preventivo.stato.toUpperCase()}
        </Badge>
      )}

      {/* Tariffario: voci preimpostate (tagliando, freni...), tocca per aggiungere */}
      <div>
        <h3 className="text-sm font-bold text-gray-800 mb-1">Tariffario lavorazioni</h3>
        <p className="text-[10px] text-gray-400 mb-2">
          Prezzi calcolati per {appuntamento.veicoli?.marca} {appuntamento.veicoli?.modello} (segmento {getSegmentoLabel(segmento).toLowerCase()}). Tocca una voce per aggiungerla, poi modifica/aggiungi a mano quello che serve.
        </p>
        <div className="space-y-1">
          {Object.entries(tariffarioPerCategoria).map(([cat, voci]) => (
            <div key={cat}>
              <button
                onClick={() => setCategoriaAperta(categoriaAperta === cat ? null : cat)}
                className="w-full flex items-center justify-between p-2.5 bg-white rounded-xl border border-gray-200 hover:border-gray-300 transition-colors cursor-pointer"
              >
                <span className="text-sm font-semibold text-gray-800">{cat}</span>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400">{voci.length} voci</span>
                  <svg className={`w-4 h-4 text-gray-400 transition-transform ${categoriaAperta === cat ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </button>
              {categoriaAperta === cat && (
                <div className="mt-1 space-y-1 pl-2">
                  {voci.map((voce) => {
                    const costoMano = voce.manodopera.ore * voce.manodopera.prezzoOra;
                    const costoRicambi = voce.ricambi.reduce((s, r) => s + (r.prezzoMin + r.prezzoMax) / 2, 0);
                    const costoTotale = costoMano + costoRicambi;
                    return (
                      <button
                        key={voce.id}
                        onClick={() => addVoce(voce)}
                        className="w-full text-left p-2.5 bg-gray-50 hover:bg-blue-50 rounded-xl border border-gray-100 hover:border-blue-200 transition-all cursor-pointer"
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-gray-800">{voce.nome}</div>
                            <div className="text-[10px] text-gray-400 mt-0.5">{voce.descrizione}</div>
                          </div>
                          <div className="text-right ml-3 shrink-0">
                            <div className="text-sm font-bold text-emerald-700">{fmtEuro(costoTotale)}</div>
                            <div className="text-[10px] text-gray-400">+ IVA</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Rows */}
      {righe.map((riga, i) => (
        <Card key={i} className="!p-3 space-y-2">
          <div className="flex items-center justify-between">
            <Badge
              color={riga.tipo === 'manodopera' ? '#1e40af' : '#92400e'}
              bg={riga.tipo === 'manodopera' ? '#dbeafe' : '#fef3c7'}
            >
              {riga.tipo === 'manodopera' ? '👷 Manodopera' : '⚙️ Ricambio'}
            </Badge>
            <button
              onClick={() => removeRiga(i)}
              className="text-red-400 hover:text-red-600 text-sm cursor-pointer"
            >
              ✕
            </button>
          </div>
          <Input
            placeholder="Descrizione"
            value={riga.desc}
            onChange={(e) => updateRiga(i, 'desc', e.target.value)}
          />
          <div className="flex gap-2">
            <Input
              type="number"
              placeholder="Qtà"
              value={riga.qta}
              onChange={(e) => updateRiga(i, 'qta', Number(e.target.value))}
              className="!w-20"
            />
            <Input
              type="number"
              placeholder="Prezzo € (IVA escl.)"
              value={riga.prezzo}
              onChange={(e) => updateRiga(i, 'prezzo', Number(e.target.value))}
            />
            <div className="flex items-center text-sm font-semibold text-gray-700 min-w-[70px] justify-end">
              {fmtEuro(riga.qta * riga.prezzo)}
            </div>
          </div>
        </Card>
      ))}

      {/* Add buttons */}
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => addRiga('manodopera')} fullWidth>
          + Manodopera
        </Button>
        <Button variant="secondary" size="sm" onClick={() => addRiga('ricambio')} fullWidth>
          + Ricambio
        </Button>
      </div>

      {/* Totals */}
      {righe.length > 0 && (
        <Card className="!p-3 bg-gray-50">
          <div className="flex justify-between text-lg font-bold text-gray-900">
            <span>Totale</span><span>{fmtEuro(totale)}</span>
          </div>
          <div className="text-[11px] text-gray-400 mt-1">IVA esclusa: viene applicata quando generi la fattura.</div>
        </Card>
      )}

      {/* Actions */}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => salva('bozza')} loading={saving} fullWidth>
          Salva bozza
        </Button>
      </div>
      <Button
        onClick={inviaPdf}
        disabled={righe.length === 0}
        loading={inviandoPdf || saving}
        className="!bg-emerald-600 hover:!bg-emerald-700"
        fullWidth
      >
        📎 Invia PDF (WhatsApp, Email...)
      </Button>
      <div className="text-[10px] text-gray-400 text-center -mt-1">
        Apre la condivisione del telefono con il PDF vero allegato. Su desktop lo scarica.
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          onClick={inviaWhatsApp}
          disabled={!cliente?.tel || righe.length === 0}
          loading={saving}
          className="!bg-green-600 hover:!bg-green-700"
          fullWidth
        >
          📱 WhatsApp (testo)
        </Button>
        <Button
          onClick={inviaEmail}
          disabled={!cliente?.email || righe.length === 0}
          loading={saving}
          className="!bg-indigo-600 hover:!bg-indigo-700"
          fullWidth
        >
          ✉️ Email (testo)
        </Button>
      </div>
      {!cliente?.tel && !cliente?.email && (
        <div className="text-[11px] text-amber-600 text-center">
          Nessun telefono o email per questo cliente: completa i suoi dati per poter inviare il preventivo.
        </div>
      )}

      {/* PDF Export */}
      {preventivo && righe.length > 0 && (
        <PDFExport appuntamento={appuntamento} preventivo={{ ...preventivo, righe, subtotale, iva: 0, totale }} />
      )}
    </div>
  );
}

// ==================== TAB FOGLIO LAVORO ====================
// Scheda semplificata: niente timer/tariffa/fatturazione da qui (la
// fatturazione vive nel preventivo -> Fatture). Solo cio' che serve al
// banco: dati veicolo, lavorazioni tipiche a crocetta, lavorazioni da
// eseguire, difetti riscontrati, e in fondo nome/operaio/firma.
const LAVORAZIONI_TIPICHE = [
  'Tagliando',
  'Cambio olio e filtri',
  'Cambio pastiglie freni',
  'Cambio dischi freni',
  'Cambio gomme',
  'Cambio batteria',
  'Cambio cinghia distribuzione',
  'Diagnosi elettronica',
  'Revisione',
  'Allineamento/convergenza',
];

function TabFoglioLavoro({ appuntamentoId, statoAppuntamento, veicolo, veicoloKm, clienteNome, clienteTel }: { appuntamentoId: string; statoAppuntamento: string; veicolo?: { marca: string; modello: string; targa?: string }; veicoloKm?: number; clienteNome?: string; clienteTel?: string }) {
  const { utente, officina, updateOfficina } = useAuthStore();
  const [foglio, setFoglio] = useState<FoglioLavoro | null>(null);
  const [difetti, setDifetti] = useState<Difetto[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const [lavorazioniTipiche, setLavorazioniTipiche] = useState<string[]>([]);
  // Voci aggiunte dall'officina stessa (es. "Controllo livelli"), in piu'
  // rispetto a quelle fisse: salvate sull'officina, valide per ogni scheda.
  const [nuovaVoceCustom, setNuovaVoceCustom] = useState('');
  const [mostraAggiungiVoce, setMostraAggiungiVoce] = useState(false);
  const [salvandoVoceCustom, setSalvandoVoceCustom] = useState(false);
  const [lavorazioniDaEseguire, setLavorazioniDaEseguire] = useState('');
  const [nomeOperaio, setNomeOperaio] = useState('');
  const [firma, setFirma] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  useEffect(() => {
    const load = async () => {
      const { data: fl } = await supabase
        .from('foglio_lavoro')
        .select('*')
        .eq('appuntamento_id', appuntamentoId)
        .maybeSingle();

      if (fl) {
        setFoglio(fl);
        setLavorazioniTipiche(fl.lavorazioni_tipiche || []);
        setLavorazioniDaEseguire(fl.lavorazioni_da_eseguire || '');
        setNomeOperaio(fl.nome_operaio || '');
        setFirma(fl.firma_operaio || '');

        const { data: dif } = await supabase
          .from('difetti')
          .select('*')
          .eq('foglio_lavoro_id', fl.id)
          .order('created_at');
        let difettiIniziali = dif || [];
        // Nessun tasto "+ Aggiungi" da premere prima di poter scrivere: uno
        // spazio vuoto e' sempre gia' pronto, come Lavorazioni da eseguire.
        // Non su una scheda gia' chiusa/firmata (sola lettura).
        if (!fl.chiuso && !difettiIniziali.some((d) => !d.descrizione.trim())) {
          const { data: nuovo } = await supabase
            .from('difetti')
            .insert({ foglio_lavoro_id: fl.id, descrizione: '', gravita: 'media', risolto: false })
            .select()
            .single();
          if (nuovo) difettiIniziali = [...difettiIniziali, nuovo];
        }
        setDifetti(difettiIniziali);
      }
      setLoading(false);
    };
    load();
  }, [appuntamentoId]);

  const creaFoglio = async () => {
    // tecnico_id e' NOT NULL: senza utente in sessione l'insert verrebbe
    // rifiutato e il pulsante sembrerebbe semplicemente non funzionare.
    if (!utente?.id) {
      showToast('Sessione utente non disponibile: rientra e riprova.');
      return;
    }
    const { data, error } = await supabase
      .from('foglio_lavoro')
      .insert({
        appuntamento_id: appuntamentoId,
        tecnico_id: utente.id,
        inizio: new Date().toISOString(),
        tempo_lavoro_ms: 0,
        pause: 0,
        chiuso: false,
      })
      .select()
      .single();
    if (error || !data) {
      showToast('Scheda non creata: ' + (error?.message || 'errore sconosciuto'));
      return;
    }
    setFoglio(data);
    // Auto-set stato to in_lavorazione if currently in_diagnosi
    if (statoAppuntamento === 'in_diagnosi') {
      controlla(await supabase.from('appuntamenti').update({ stato: 'in_lavorazione' }).eq('id', appuntamentoId));
    }
    showToast('Scheda di lavoro creata');
  };

  const toggleLavorazione = async (voce: string) => {
    if (!foglio) return;
    const nuove = lavorazioniTipiche.includes(voce)
      ? lavorazioniTipiche.filter((v) => v !== voce)
      : [...lavorazioniTipiche, voce];
    setLavorazioniTipiche(nuove);
    const { error } = await supabase.from('foglio_lavoro').update({ lavorazioni_tipiche: nuove }).eq('id', foglio.id);
    if (error) showToast('Lavorazione non salvata: ' + error.message);
  };

  const vociCustom = officina?.lavorazioni_tipiche_custom || [];
  const vociDisponibili = [...LAVORAZIONI_TIPICHE, ...vociCustom];

  // Aggiunge una nuova voce personalizzata (es. "Controllo livelli") alle
  // lavorazioni tipiche dell'officina, valida da ora in poi su ogni scheda
  // di ogni veicolo, e la spunta subito su questa.
  const aggiungiVoceCustom = async () => {
    const label = nuovaVoceCustom.trim();
    if (!label || !officina) return;
    if (vociDisponibili.some((v) => v.toLowerCase() === label.toLowerCase())) {
      setNuovaVoceCustom('');
      setMostraAggiungiVoce(false);
      if (!lavorazioniTipiche.includes(label)) toggleLavorazione(label);
      return;
    }
    setSalvandoVoceCustom(true);
    const nuoveVociCustom = [...vociCustom, label];
    const { error } = await supabase.from('officine').update({ lavorazioni_tipiche_custom: nuoveVociCustom }).eq('id', officina.id);
    setSalvandoVoceCustom(false);
    if (error) { showToast('Voce non salvata: ' + error.message); return; }
    updateOfficina({ lavorazioni_tipiche_custom: nuoveVociCustom });
    setNuovaVoceCustom('');
    setMostraAggiungiVoce(false);
    toggleLavorazione(label);
  };

  const rimuoviVoceCustom = async (voce: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!officina) return;
    if (!confirm(`Togliere "${voce}" dalle lavorazioni tipiche per le prossime schede? Resta spuntata qui se gia' selezionata.`)) return;
    const nuoveVociCustom = vociCustom.filter((v) => v !== voce);
    const { error } = await supabase.from('officine').update({ lavorazioni_tipiche_custom: nuoveVociCustom }).eq('id', officina.id);
    if (error) { showToast('Non rimossa: ' + error.message); return; }
    updateOfficina({ lavorazioni_tipiche_custom: nuoveVociCustom });
  };

  const salvaLavorazioniDaEseguire = async () => {
    if (!foglio) return;
    const { error } = await supabase.from('foglio_lavoro').update({ lavorazioni_da_eseguire: lavorazioniDaEseguire || null }).eq('id', foglio.id);
    if (error) showToast('Non salvato: ' + error.message);
  };

  const salvaOperaioFirma = async () => {
    if (!foglio) return;
    const { error } = await supabase
      .from('foglio_lavoro')
      .update({ nome_operaio: nomeOperaio || null, firma_operaio: firma || null })
      .eq('id', foglio.id);
    if (error) showToast('Non salvato: ' + error.message);
  };

  // ---- DIFETTI CRUD ----
  const addDifetto = async () => {
    if (!foglio) return;
    const { data } = await supabase
      .from('difetti')
      .insert({ foglio_lavoro_id: foglio.id, descrizione: '', gravita: 'media', risolto: false })
      .select()
      .single();
    if (data) setDifetti([...difetti, data]);
  };

  const updateDifetto = async (id: string, updates: Partial<Difetto>) => {
    controlla(await supabase.from('difetti').update(updates).eq('id', id));
    setDifetti(difetti.map((d) => (d.id === id ? { ...d, ...updates } : d)));
  };

  // Appena l'unico spazio vuoto rimasto viene scritto, ne compare subito un
  // altro sotto: cosi' non serve mai un tasto "+ Aggiungi" per registrarne
  // piu' di uno, ma non compare uno spazio in piu' a ogni singola lettera
  // digitata (va chiamata solo su blur, a modifica finita).
  const ensureBlankDifettoDopo = (idAppenaScritto: string, testo: string) => {
    if (!testo.trim()) return;
    const esisteAltroVuoto = difetti.some((d) => d.id !== idAppenaScritto && !d.descrizione.trim());
    if (!esisteAltroVuoto) addDifetto();
  };

  const deleteDifetto = async (id: string) => {
    if (!confirm('Eliminare questo difetto?')) return;
    controlla(await supabase.from('difetti').delete().eq('id', id));
    setDifetti(difetti.filter((d) => d.id !== id));
    showToast('Difetto rimosso');
  };

  const toggleRisolto = async (id: string, current: boolean) => {
    await updateDifetto(id, { risolto: !current });
  };

  const chiudiFoglio = async () => {
    if (!foglio) return;
    const { error } = await supabase
      .from('foglio_lavoro')
      .update({ fine: new Date().toISOString(), chiuso: true })
      .eq('id', foglio.id);
    if (error) { showToast('Lavoro non chiuso: ' + error.message); return; }
    setFoglio({ ...foglio, chiuso: true, fine: new Date().toISOString() });
    controlla(await supabase.from('appuntamenti').update({ stato: 'pronto' }).eq('id', appuntamentoId));
    showToast('Lavoro completato');
  };

  const riapriFoglio = async () => {
    if (!foglio) return;
    controlla(await supabase.from('foglio_lavoro').update({ chiuso: false, fine: null }).eq('id', foglio.id));
    setFoglio({ ...foglio, chiuso: false, fine: undefined });
    controlla(await supabase.from('appuntamenti').update({ stato: 'in_lavorazione' }).eq('id', appuntamentoId));
    showToast('Lavoro riaperto');
  };

  const stampaScheda = () => {
    if (!foglio) return;
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Scheda di lavoro — ${escapeHtml(officina?.nome || 'OfficinAI')}</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',Arial,sans-serif;padding:30px;color:#333;font-size:13px}
.header{display:flex;justify-content:space-between;margin-bottom:14px;padding-bottom:8px;border-bottom:3px solid #1a56db}
.header h1{color:#1a56db;font-size:18px}
.info-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}
.info-box{background:#f8f9fa;border-radius:8px;padding:7px}.info-box label{font-size:9px;color:#9ca3af;text-transform:uppercase}.info-box p{font-weight:600;margin-top:2px;font-size:12px}
.section{margin-bottom:12px}.section h2{font-size:12px;color:#1a56db;margin-bottom:6px;padding-bottom:3px;border-bottom:1px solid #ddd}
.checklist{display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px}
.check{display:flex;align-items:center;gap:5px;font-size:11px}
.box{width:12px;height:12px;border:2px solid #333;border-radius:3px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;flex-shrink:0}
.firme{margin-top:20px;display:flex;justify-content:space-between}
.firma-box{text-align:center;width:30%}.firma-box .line{border-bottom:1px solid #333;height:30px;margin-bottom:5px}
.firma-box p{font-size:10px;color:#666}
@media print{body{padding:12px}}</style></head><body>
<div class="header"><h1>${escapeHtml(officina?.nome || 'OfficinAI')}</h1><div style="text-align:right"><strong>SCHEDA DI LAVORO</strong><br>${new Date().toLocaleDateString('it-IT')}</div></div>
<div class="info-grid">
<div class="info-box"><label>Marca</label><p>${escapeHtml(veicolo?.marca || '—')}</p></div>
<div class="info-box"><label>Modello</label><p>${escapeHtml(veicolo?.modello || '—')}</p></div>
<div class="info-box"><label>Chilometri</label><p>${veicoloKm?.toLocaleString('it-IT') || '—'}</p></div>
<div class="info-box"><label>Telefono</label><p>${escapeHtml(clienteTel || '—')}</p></div>
</div>
${lavorazioniTipiche.length > 0 ? `<div class="section"><h2>Lavorazioni eseguite</h2><div class="checklist">${lavorazioniTipiche.map((v) => `<div class="check"><span class="box">✓</span>${escapeHtml(v)}</div>`).join('')}</div></div>` : ''}
${lavorazioniDaEseguire ? `<div class="section"><h2>Lavorazioni da eseguire</h2><p>${escapeHtml(lavorazioniDaEseguire).replace(/\n/g, '<br>')}</p></div>` : ''}
${difetti.length > 0 ? `<div class="section"><h2>Difetti riscontrati</h2>${difetti.map((d) => `<p>• ${escapeHtml(d.descrizione || '—')} (${escapeHtml(d.gravita)})${d.risolto ? ' — risolto' : ''}</p>`).join('')}</div>` : ''}
<div class="firme">
<div class="firma-box"><div class="line"></div><p>Nome cliente${clienteNome ? `<br><strong>${escapeHtml(clienteNome)}</strong>` : ''}</p></div>
<div class="firma-box"><div class="line"></div><p>Operaio${nomeOperaio ? `<br><strong>${escapeHtml(nomeOperaio)}</strong>` : ''}</p></div>
<div class="firma-box"><div class="line"></div><p>Firma${firma ? `<br><strong>${escapeHtml(firma)}</strong>` : ''}</p></div>
</div>
</body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); setTimeout(() => w.print(), 500); }
  };

  if (loading) return <div className="text-center py-4 text-sm text-gray-400">Caricamento...</div>;

  if (!foglio) {
    return (
      <div className="text-center py-8">
        <div className="text-4xl mb-3">🔧</div>
        <p className="text-gray-500 text-sm mb-1">Nessuna scheda di lavoro aperta</p>
        <Button onClick={creaFoglio}>Crea scheda di lavoro</Button>
      </div>
    );
  }

  const isChiuso = foglio.chiuso;

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm px-4 py-2.5 rounded-xl shadow-lg animate-fade-in">
          {toast}
        </div>
      )}

      {/* Dati veicolo */}
      <Card className="!p-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[10px] text-gray-400 uppercase">Marca</div>
            <div className="text-sm font-semibold text-gray-900">{veicolo?.marca || '—'}</div>
          </div>
          <div>
            <div className="text-[10px] text-gray-400 uppercase">Modello</div>
            <div className="text-sm font-semibold text-gray-900">{veicolo?.modello || '—'}</div>
          </div>
          <div>
            <div className="text-[10px] text-gray-400 uppercase">Chilometri</div>
            <div className="text-sm font-semibold text-gray-900">{veicoloKm?.toLocaleString('it-IT') || '—'} km</div>
          </div>
          <div>
            <div className="text-[10px] text-gray-400 uppercase">Telefono</div>
            {clienteTel ? (
              <a href={`tel:${clienteTel}`} className="text-sm font-semibold text-blue-600 hover:underline">{clienteTel}</a>
            ) : (
              <div className="text-sm font-semibold text-gray-900">—</div>
            )}
          </div>
        </div>
        {isChiuso && <div className="mt-2 text-xs font-semibold text-emerald-600">✓ COMPLETATO</div>}
      </Card>

      {/* Lavorazioni tipiche */}
      <Card className="!p-3 space-y-2">
        <h3 className="text-sm font-semibold text-gray-900">Lavorazioni tipiche</h3>
        <div className="grid grid-cols-2 gap-2">
          {vociDisponibili.map((voce) => {
            const checked = lavorazioniTipiche.includes(voce);
            const isCustom = vociCustom.includes(voce);
            return (
              <button
                key={voce}
                onClick={() => toggleLavorazione(voce)}
                disabled={isChiuso}
                className={`flex items-center justify-between gap-2 p-2 rounded-lg border-2 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                  checked ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${checked ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300'}`}>
                    {checked && <span className="text-xs">✓</span>}
                  </span>
                  <span className="text-xs font-medium text-gray-800 truncate">{voce}</span>
                </span>
                {isCustom && !isChiuso && (
                  <span
                    onClick={(e) => rimuoviVoceCustom(voce, e)}
                    className="text-gray-300 hover:text-red-500 cursor-pointer text-xs px-1 shrink-0"
                    title="Togli questa voce personalizzata dalle prossime schede"
                  >
                    ✕
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!isChiuso && (
          mostraAggiungiVoce ? (
            <div className="flex items-center gap-2 mt-1">
              <input
                type="text"
                value={nuovaVoceCustom}
                onChange={(e) => setNuovaVoceCustom(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') aggiungiVoceCustom(); }}
                placeholder="Es. Controllo livelli"
                autoFocus
                className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                onClick={aggiungiVoceCustom}
                disabled={salvandoVoceCustom || !nuovaVoceCustom.trim()}
                className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {salvandoVoceCustom ? '...' : 'Aggiungi'}
              </button>
              <button
                onClick={() => { setMostraAggiungiVoce(false); setNuovaVoceCustom(''); }}
                className="px-2.5 py-2 rounded-lg border border-gray-200 text-gray-600 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
          ) : (
            <button onClick={() => setMostraAggiungiVoce(true)} className="text-xs text-blue-600 hover:underline cursor-pointer">
              + Aggiungi voce personalizzata
            </button>
          )
        )}
      </Card>

      {/* Lavorazioni da eseguire */}
      <Card className="!p-3 space-y-2">
        <h3 className="text-sm font-semibold text-gray-900">Lavorazioni da eseguire</h3>
        <div className="flex items-start gap-2">
          <textarea
            value={lavorazioniDaEseguire}
            onChange={(e) => setLavorazioniDaEseguire(e.target.value)}
            onBlur={salvaLavorazioniDaEseguire}
            disabled={isChiuso}
            rows={5}
            placeholder="Descrivi qui il lavoro da fare..."
            className="flex-1 text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none disabled:opacity-60"
          />
          {!isChiuso && (
            <VoiceButton onResult={(text) => {
              setLavorazioniDaEseguire(text);
              if (foglio) supabase.from('foglio_lavoro').update({ lavorazioni_da_eseguire: text || null }).eq('id', foglio.id);
            }} />
          )}
        </div>
      </Card>

      {/* Difetti riscontrati */}
      <div>
        <h3 className="text-sm font-semibold text-gray-900 mb-2">
          Difetti riscontrati <span className="text-gray-400 font-normal">({difetti.filter((d) => d.descrizione.trim()).length})</span>
        </h3>
        {isChiuso && difetti.length === 0 && (
          <div className="text-center py-3 text-xs text-gray-400">Nessun difetto registrato</div>
        )}
        {difetti.map((d) => {
          const gCfg = GRAVITA_CONFIG[d.gravita] || GRAVITA_CONFIG.media;
          return (
            <div key={d.id} className="border border-gray-200 rounded-xl p-3 mb-2 bg-white">
              <div className="flex items-center gap-2 mb-2">
                <button
                  onClick={() => toggleRisolto(d.id, d.risolto)}
                  className={`w-6 h-6 rounded border-2 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    d.risolto ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-300 hover:border-gray-400'
                  }`}
                >
                  {d.risolto && <span className="text-xs">✓</span>}
                </button>
                <Badge color={gCfg.color} bg={gCfg.bg}>
                  {gCfg.label}
                </Badge>
                <select
                  value={d.gravita}
                  onChange={(e) => {
                    const g = e.target.value as Difetto['gravita'];
                    setDifetti(difetti.map((x) => (x.id === d.id ? { ...x, gravita: g } : x)));
                    updateDifetto(d.id, { gravita: g });
                  }}
                  className="text-[10px] border border-gray-200 rounded-lg px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500 ml-auto"
                >
                  <option value="bassa">Bassa</option>
                  <option value="media">Media</option>
                  <option value="alta">Alta</option>
                  <option value="critica">Critica</option>
                </select>
              </div>
              <div className="flex items-center gap-2 mb-2">
                <textarea
                  value={d.descrizione}
                  onChange={(e) => setDifetti(difetti.map((x) => (x.id === d.id ? { ...x, descrizione: e.target.value } : x)))}
                  onBlur={() => { updateDifetto(d.id, { descrizione: d.descrizione }); ensureBlankDifettoDopo(d.id, d.descrizione); }}
                  placeholder="Descrizione del difetto..."
                  rows={2}
                  className="flex-1 text-sm border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
                <VoiceButton onResult={(text) => {
                  const updated = difetti.map((x) => (x.id === d.id ? { ...x, descrizione: text } : x));
                  setDifetti(updated);
                  updateDifetto(d.id, { descrizione: text });
                  ensureBlankDifettoDopo(d.id, text);
                }} />
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={d.consigliato || ''}
                  onChange={(e) => setDifetti(difetti.map((x) => (x.id === d.id ? { ...x, consigliato: e.target.value } : x)))}
                  onBlur={() => updateDifetto(d.id, { consigliato: d.consigliato })}
                  placeholder="Azione consigliata (es. Sostituire entro 10.000 km)"
                  className="flex-1 text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button onClick={() => deleteDifetto(d.id)} className="text-[11px] text-red-500 hover:text-red-700 cursor-pointer shrink-0">
                  Elimina
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Nome / Operaio / Firma */}
      <Card className="!p-3 space-y-2">
        <h3 className="text-sm font-semibold text-gray-900">Nome, operaio, firma</h3>
        <div>
          <label className="text-[11px] text-gray-500 mb-0.5 block">Nome cliente</label>
          <div className="text-sm font-semibold text-gray-900">{clienteNome || '—'}</div>
        </div>
        <div>
          <label className="text-[11px] text-gray-500 mb-0.5 block">Operaio</label>
          <input
            value={nomeOperaio}
            onChange={(e) => setNomeOperaio(e.target.value)}
            onBlur={salvaOperaioFirma}
            placeholder="Nome e cognome operaio"
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label className="text-[11px] text-gray-500 mb-0.5 block">Firma</label>
          <input
            value={firma}
            onChange={(e) => setFirma(e.target.value)}
            onBlur={salvaOperaioFirma}
            placeholder="Firma (nome e cognome)"
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </Card>

      <div className="space-y-2">
        <button
          onClick={stampaScheda}
          className="w-full p-3 rounded-2xl bg-gradient-to-r from-gray-600 to-gray-700 text-white hover:from-gray-700 hover:to-gray-800 transition-all cursor-pointer shadow-lg"
        >
          <div className="text-center flex items-center justify-center gap-2">
            <span className="text-lg">🖨️</span>
            <span className="font-bold text-xs">Stampa scheda</span>
          </div>
        </button>
        {!isChiuso ? (
          <Button onClick={chiudiFoglio} variant="danger" fullWidth>✓ Chiudi lavoro</Button>
        ) : (
          <Button onClick={riapriFoglio} variant="secondary" fullWidth>🔄 Riapri lavoro</Button>
        )}
      </div>
    </div>
  );
}
