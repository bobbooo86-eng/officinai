import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { InstallAppButton } from './InstallAppButton';

interface LandingPageProps {
  onEnter: () => void;
  onLogin?: () => void;
}

// Posti dell'offerta di lancio: il numero rimasto arriva dal database
// (funzione posti_lancio_rimasti), scala da solo a ogni nuova officina.
const POSTI_TOTALI = 20;

const WHATSAPP_NUMERO = '393488552285';
const WHATSAPP_LABEL = '348 855 2285';
const whatsappLink = (testo?: string) =>
  `https://wa.me/${WHATSAPP_NUMERO}${testo ? `?text=${encodeURIComponent(testo)}` : ''}`;

const GOLD = '#D4AF37';

const benefici = [
  {
    icon: '📋',
    title: 'Ogni auto sotto controllo.',
    desc: 'La dashboard kanban ti mostra a che punto è ogni lavoro: in attesa, in lavorazione, pronta.',
  },
  {
    icon: '🧾',
    title: 'Preventivi in 2 minuti.',
    desc: 'Listino di 57 operazioni già pronte: scegli, aggiungi i ricambi, invia.',
  },
  {
    icon: '⏱️',
    title: 'Tempi veri, costi veri.',
    desc: 'Fogli di lavoro con timer: sai quanto dura ogni intervento e quanto rende.',
  },
  {
    icon: '🤖',
    title: 'Diagnosi AI.',
    desc: 'Scrivi il sintomo, ricevi le cause probabili e i controlli da fare.',
  },
  {
    icon: '📱',
    title: 'Il cliente segue la sua auto in diretta.',
    desc: "Dal portale cliente vede ogni cambio di stato in tempo reale, dall'accettazione alla consegna, e prenota da solo.",
  },
  {
    icon: '💬',
    title: 'Clienti avvisati senza telefonate.',
    desc: "Notifica WhatsApp automatica quando l'auto è pronta.",
  },
  {
    icon: '👥',
    title: 'Ognuno al suo posto.',
    desc: 'Ruoli per titolare, accettazione e meccanici: ognuno vede quello che gli serve.',
  },
  {
    icon: '🚗',
    title: 'In arrivo: compravendita tra professionisti.',
    desc: 'Presto potrai pubblicare e trovare annunci di auto e ricambi in un portale riservato a officine, carrozzerie e gommisti.',
    inArrivo: true,
  },
];

const piani = [
  { nome: 'Lancio (primi 20)', prezzo: '29 €/mese', nota: 'bloccato per 12 mesi', annunci: '15 (come il Premium)', evidenza: true },
  { nome: 'Base', prezzo: '39 €/mese', nota: '', annunci: '5', evidenza: false },
  { nome: 'Intermedio', prezzo: '69 €/mese', nota: '', annunci: '10', evidenza: false },
  { nome: 'Premium', prezzo: '99 €/mese', nota: '', annunci: '15', evidenza: false },
];

const demoSlides = [
  {
    title: 'Dashboard kanban',
    desc: 'Ogni auto ha la sua scheda. La sposti con un dito e tutta l’officina sa a che punto è.',
    righe: ['In attesa', 'In lavorazione', 'Pronta'],
  },
  {
    title: 'Preventivo in 2 minuti',
    desc: 'Scegli l’auto, scegli le operazioni dal listino di 57 voci, aggiungi i ricambi e invia.',
    righe: ['Scegli l’auto', 'Scegli le operazioni dal listino', 'Aggiungi i ricambi', 'Invia al cliente'],
  },
  {
    title: 'Diagnosi AI',
    desc: 'Scrivi il sintomo e ricevi le cause più probabili e i controlli da fare.',
    righe: ['Scrivi il sintomo', 'Cause probabili', 'Controlli consigliati'],
  },
  {
    title: 'Stato lavori in diretta',
    desc: 'Il cliente vede dal suo telefono ogni cambio di stato, in tempo reale, e riceve il WhatsApp quando l’auto è pronta.',
    righe: ['Accettata', 'In diagnosi', 'In lavorazione', 'Pronta: WhatsApp inviato'],
  },
  {
    title: 'Staff, ruoli e timer',
    desc: 'Il titolare vede tutto, il meccanico vede i suoi lavori e avvia il timer, l’accettazione gestisce clienti e preventivi.',
    righe: ['Titolare', 'Accettazione', 'Meccanico'],
  },
];

function useScrollAnimation() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } },
      { threshold: 0.1 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, visible };
}

function AnimatedSection({ children, className = '', delay = 0, id }: { children: React.ReactNode; className?: string; delay?: number; id?: string }) {
  const { ref, visible } = useScrollAnimation();
  return (
    <div
      ref={ref}
      id={id}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(32px)',
        transition: `opacity 0.7s ease ${delay}ms, transform 0.7s ease ${delay}ms`,
      }}
    >
      {children}
    </div>
  );
}

const btnGold =
  'inline-flex items-center justify-center px-8 py-4 bg-[#D4AF37] text-black font-extrabold text-lg rounded-2xl hover:bg-[#E5C158] active:scale-95 transition-all shadow-lg shadow-[#D4AF37]/20 cursor-pointer';
const btnOutline =
  'inline-flex items-center justify-center px-8 py-4 border-2 border-[#D4AF37]/60 text-[#D4AF37] font-bold text-lg rounded-2xl hover:bg-[#D4AF37]/10 active:scale-95 transition-all cursor-pointer';
const inputCls =
  'w-full px-4 py-3 rounded-xl border border-white/15 bg-white/5 text-white placeholder-white/30 focus:ring-2 focus:ring-[#D4AF37] focus:border-transparent outline-none transition-all';

export function LandingPage({ onEnter, onLogin }: LandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showDemo, setShowDemo] = useState(false);
  const [demoSlide, setDemoSlide] = useState(0);
  const [contactForm, setContactForm] = useState({ nome: '', email: '', telefono: '', messaggio: '' });
  const [contactStatus, setContactStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
  const [postiRimasti, setPostiRimasti] = useState<number | null>(null);

  useEffect(() => {
    supabase.rpc('posti_lancio_rimasti').then(({ data, error }) => {
      if (!error && typeof data === 'number') setPostiRimasti(data);
    });
  }, []);
  const POSTI_RIMASTI = postiRimasti ?? POSTI_TOTALI;
  const lancioEsaurito = postiRimasti === 0;

  const handleContactSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setContactStatus('sending');
    const { error } = await supabase.from('contatti_landing').insert({
      nome: contactForm.nome,
      email: contactForm.email,
      telefono: contactForm.telefono || null,
      messaggio: contactForm.messaggio,
    });
    if (error) {
      console.error('Contact form error:', error);
      setContactStatus('error');
    } else {
      setContactStatus('success');
      setContactForm({ nome: '', email: '', telefono: '', messaggio: '' });
      setTimeout(() => setContactStatus('idle'), 5000);
    }
  };

  const closeDemo = () => { setShowDemo(false); setDemoSlide(0); };

  // Avanzamento automatico della demo ogni 5 secondi
  useEffect(() => {
    if (!showDemo) return;
    const timer = setInterval(() => {
      setDemoSlide((prev) => (prev < demoSlides.length - 1 ? prev + 1 : 0));
    }, 5000);
    return () => clearInterval(timer);
  }, [showDemo, demoSlide]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest('a[href^="#"]');
      if (anchor) {
        e.preventDefault();
        const id = anchor.getAttribute('href')?.slice(1);
        if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, []);

  const navLinks: [string, string][] = [
    ['#funzioni', 'Funzioni'],
    ['#compravendita', 'Compravendita'],
    ['#garage-257', 'Garage 257'],
    ['#prezzi', 'Prezzi'],
    ['#contatti', 'Contatti'],
  ];

  const slide = demoSlides[demoSlide];

  return (
    <div className="min-h-screen bg-black text-white overflow-x-hidden">
      <style>{`
        @keyframes fadeInUp { from { opacity:0; transform:translateY(30px); } to { opacity:1; transform:translateY(0); } }
        @keyframes progressBar { from { width:0% } to { width:100% } }
        .animate-fade-in-up { animation:fadeInUp 0.8s ease-out both; }
        .animate-fade-in-up-1 { animation:fadeInUp 0.8s ease-out 0.15s both; }
        .animate-fade-in-up-2 { animation:fadeInUp 0.8s ease-out 0.3s both; }
        .gold-text { background:linear-gradient(135deg, #F5D77A 0%, ${GOLD} 50%, #B8902B 100%); -webkit-background-clip:text; -webkit-text-fill-color:transparent; background-clip:text; }
        .hero-glow { background:radial-gradient(ellipse 80% 50% at 50% -20%, rgba(212,175,55,0.22), transparent); }
        .hover-lift { transition:transform 0.3s ease, border-color 0.3s ease; }
        .hover-lift:hover { transform:translateY(-4px); }
      `}</style>

      {/* ── DEMO ── */}
      {showDemo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm" onClick={closeDemo}>
          <div className="relative w-full max-w-2xl mx-4" onClick={(e) => e.stopPropagation()}>
            <button onClick={closeDemo} className="absolute -top-12 right-0 text-white/70 text-sm font-bold hover:text-white cursor-pointer">
              Chiudi ✕
            </button>
            <div className="rounded-2xl overflow-hidden border border-[#D4AF37]/40 bg-neutral-950 shadow-2xl">
              <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <img src="/icons/icon-192.png" alt="OfficinAI" className="w-7 h-7 rounded-lg object-cover" />
                  <span className="font-bold text-sm">OfficinAI</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {demoSlides.map((_, i) => (
                    <button
                      key={i}
                      onClick={() => setDemoSlide(i)}
                      aria-label={`Vai alla schermata ${i + 1}`}
                      className={`h-2 rounded-full transition-all cursor-pointer ${i === demoSlide ? 'bg-[#D4AF37] w-6' : 'bg-white/30 w-2 hover:bg-white/50'}`}
                    />
                  ))}
                </div>
                <span className="text-white/40 text-xs">{demoSlide + 1}/{demoSlides.length}</span>
              </div>
              <div className="h-0.5 bg-white/10">
                <div key={`progress-${demoSlide}`} className="h-full bg-[#D4AF37]/70" style={{ width: '0%', animation: 'progressBar 5s linear forwards' }} />
              </div>
              <div key={demoSlide} className="px-6 sm:px-10 py-8">
                <div className="text-[#D4AF37] text-xs font-bold uppercase tracking-widest mb-2">Come funziona</div>
                <h3 className="text-2xl sm:text-3xl font-extrabold mb-3">{slide.title}</h3>
                <p className="text-white/70 text-sm mb-6 max-w-md">{slide.desc}</p>
                <div className="space-y-2.5">
                  {slide.righe.map((r, i) => (
                    <div
                      key={r}
                      className="flex items-center gap-3 bg-white/5 border border-white/10 rounded-xl px-4 py-3"
                      style={{ opacity: 0, animation: `fadeInUp 0.4s ease ${i * 150}ms forwards` }}
                    >
                      <span className="w-6 h-6 rounded-full bg-[#D4AF37] text-black text-xs font-extrabold flex items-center justify-center shrink-0">{i + 1}</span>
                      <span className="text-sm font-semibold">{r}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between px-6 sm:px-10 py-5 border-t border-white/10">
                <button
                  onClick={() => setDemoSlide(Math.max(0, demoSlide - 1))}
                  disabled={demoSlide === 0}
                  className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer ${demoSlide === 0 ? 'text-white/20' : 'text-white bg-white/10 hover:bg-white/20'}`}
                >
                  ← Indietro
                </button>
                {demoSlide < demoSlides.length - 1 ? (
                  <button onClick={() => setDemoSlide(demoSlide + 1)} className="px-5 py-2 bg-[#D4AF37] text-black rounded-xl text-sm font-bold hover:bg-[#E5C158] cursor-pointer">
                    Avanti →
                  </button>
                ) : (
                  <button onClick={() => { closeDemo(); onEnter(); }} className="px-5 py-2 bg-[#D4AF37] text-black rounded-xl text-sm font-bold hover:bg-[#E5C158] cursor-pointer">
                    {lancioEsaurito ? 'Prova gratis per 14 giorni' : 'Prova gratis per 1 mese'} →
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── NAVBAR ── */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-black/80 backdrop-blur-xl border-b border-[#D4AF37]/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/icons/icon-192.png" alt="OfficinAI" className="w-9 h-9 rounded-xl object-cover" />
            <span className="text-xl font-extrabold tracking-tight">Officin<span className="text-[#D4AF37]">AI</span></span>
          </div>
          <div className="hidden md:flex items-center gap-7 text-sm font-medium text-white/60">
            {navLinks.map(([href, label]) => (
              <a key={href} href={href} className="hover:text-[#D4AF37] transition-colors">{label}</a>
            ))}
          </div>
          <div className="hidden md:flex items-center gap-3">
            <InstallAppButton />
            <button onClick={onLogin || onEnter} className="text-sm font-semibold text-white/70 hover:text-[#D4AF37] transition-colors cursor-pointer">
              Accedi
            </button>
            <button onClick={onEnter} className="px-5 py-2 text-sm font-bold bg-[#D4AF37] text-black rounded-xl hover:bg-[#E5C158] active:scale-95 transition-all cursor-pointer">
              Prova gratis →
            </button>
          </div>
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} aria-label="Menu" className="md:hidden p-2 rounded-lg hover:bg-white/10 transition-colors">
            <div className="w-5 h-0.5 bg-white/80 mb-1.5 transition-all" style={{ transform: mobileMenuOpen ? 'rotate(45deg) translateY(8px)' : '' }} />
            <div className="w-5 h-0.5 bg-white/80 mb-1.5" style={{ opacity: mobileMenuOpen ? 0 : 1 }} />
            <div className="w-5 h-0.5 bg-white/80" style={{ transform: mobileMenuOpen ? 'rotate(-45deg) translateY(-8px)' : '' }} />
          </button>
        </div>
        {mobileMenuOpen && (
          <div className="md:hidden bg-black border-t border-white/10 px-4 py-4 space-y-2">
            {navLinks.map(([href, label]) => (
              <a key={href} href={href} className="block py-2.5 text-sm font-medium text-white/80 hover:text-[#D4AF37] transition-colors">{label}</a>
            ))}
            <div className="pt-3 flex flex-col gap-2">
              <InstallAppButton fullWidth />
              <button onClick={onLogin || onEnter} className="w-full py-2.5 text-sm font-semibold text-white/80 border border-white/20 rounded-xl cursor-pointer">Accedi</button>
              <button onClick={onEnter} className="w-full py-2.5 text-sm font-bold bg-[#D4AF37] text-black rounded-xl cursor-pointer">Prova gratis →</button>
            </div>
          </div>
        )}
      </nav>

      {/* ── 1. HERO ── */}
      <section className="relative pt-32 pb-24 sm:pt-40 sm:pb-32 overflow-hidden">
        <div className="absolute inset-0 hero-glow pointer-events-none" />
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight leading-[1.08] animate-fade-in-up">
            Il gestionale per officine <span className="gold-text">nato in officina.</span>
          </h1>
          <p className="mt-7 text-lg sm:text-xl text-white/70 leading-relaxed max-w-2xl mx-auto animate-fade-in-up-1">
            OfficinAI organizza lavori, preventivi e clienti in un'unica app. L'ha creata un meccanico per la sua officina,
            Garage 257 a Roma. Ora è pronta per la tua.
          </p>
          <div className="mt-10 flex flex-col sm:flex-row gap-4 justify-center animate-fade-in-up-2">
            <button onClick={onEnter} className={btnGold}>{lancioEsaurito ? 'Prova gratis per 14 giorni' : 'Prova gratis per 1 mese'} →</button>
            <button onClick={() => setShowDemo(true)} className={btnOutline}>▶ Guarda la demo in 2 minuti</button>
          </div>
          <div className="mt-5 flex justify-center animate-fade-in-up-2">
            <InstallAppButton variant="hero" />
          </div>
          <p className="mt-6 text-sm text-white/60 animate-fade-in-up-2">
            {lancioEsaurito ? (
              <>Offerta di lancio esaurita: <strong className="text-[#D4AF37]">14 giorni di prova gratis</strong> per tutti.</>
            ) : (
              <>
                Solo per le prime {POSTI_TOTALI} officine: 1 mese gratis e prezzo bloccato.{' '}
                <strong className="text-[#D4AF37]">Restano {POSTI_RIMASTI} posti.</strong>
              </>
            )}
          </p>
        </div>
      </section>

      {/* ── 2. IL PROBLEMA ── */}
      <section className="py-20 sm:py-24 bg-neutral-950 border-y border-white/5">
        <AnimatedSection className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="text-3xl sm:text-5xl font-extrabold mb-6">
            Lavori in officina, <span className="gold-text">non in ufficio.</span>
          </h2>
          <p className="text-lg sm:text-xl text-white/70 leading-relaxed">
            Foglietti sul bancone, telefonate continue per sapere se l'auto è pronta, preventivi scritti a mano la sera.
            Ogni settimana se ne vanno ore che potresti fatturare.
          </p>
        </AnimatedSection>
      </section>

      {/* ── 3. BENEFICI ── */}
      <section id="funzioni" className="py-20 sm:py-28">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <AnimatedSection className="text-center mb-14">
            <h2 className="text-3xl sm:text-5xl font-extrabold">
              Tutto quello che serve. <span className="gold-text">Niente di più.</span>
            </h2>
          </AnimatedSection>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {benefici.map((b, i) => (
              <AnimatedSection key={b.title} delay={(i % 4) * 80}>
                <div className={`hover-lift h-full p-6 rounded-2xl border ${b.inArrivo ? 'border-[#D4AF37]/60 bg-[#D4AF37]/5' : 'border-white/10 bg-white/[0.03] hover:border-[#D4AF37]/40'}`}>
                  <div className="text-3xl mb-4">{b.icon}</div>
                  {b.inArrivo && (
                    <span className="inline-block mb-2 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-widest bg-[#D4AF37] text-black rounded">In arrivo</span>
                  )}
                  <h3 className="font-extrabold text-[#D4AF37] mb-2">{b.title.replace(/^In arrivo: /, '')}</h3>
                  <p className="text-sm text-white/70 leading-relaxed">{b.desc}</p>
                </div>
              </AnimatedSection>
            ))}
          </div>
        </div>
      </section>

      {/* ── 4. IN ARRIVO: COMPRAVENDITA ── */}
      <section id="compravendita" className="py-20 sm:py-28 bg-neutral-950 border-y border-[#D4AF37]/20">
        <AnimatedSection className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-block mb-5 px-3 py-1 text-xs font-extrabold uppercase tracking-widest border border-[#D4AF37] text-[#D4AF37] rounded-full">
            In arrivo: compravendita riservata al settore
          </span>
          <h2 className="text-3xl sm:text-5xl font-extrabold mb-6">
            Presto: auto e ricambi, <span className="gold-text">solo tra professionisti.</span>
          </h2>
          <p className="text-lg text-white/70 leading-relaxed mb-10">
            Stiamo aggiungendo a OfficinAI un mercato chiuso: solo officine, carrozzerie e gommisti. Potrai pubblicare annunci
            di auto in permuta e ricambi fermi in magazzino, e trovare il pezzo che ti serve da un collega. Niente privati,
            niente perditempo. Chi si abbona ora lo avrà incluso al lancio: fino a 5 auto in vendita con il piano Base,
            10 con l'Intermedio e 15 con il Premium.
          </p>
          <a
            href={whatsappLink('Ciao Daniele, avvisami al lancio della compravendita (MERCATO)')}
            target="_blank"
            rel="noopener noreferrer"
            className={btnGold}
          >
            Avvisami al lancio
          </a>
        </AnimatedSection>
      </section>

      {/* ── 5. CASO GARAGE 257 ── */}
      <section id="garage-257" className="py-20 sm:py-28">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <AnimatedSection className="text-center mb-12">
            <h2 className="text-3xl sm:text-5xl font-extrabold">
              Lo usiamo tutti i giorni. <span className="gold-text">Ecco cosa è cambiato.</span>
            </h2>
          </AnimatedSection>
          <div className="grid md:grid-cols-2 gap-10 items-center">
            <AnimatedSection>
              <p className="text-lg text-white/75 leading-relaxed">
                Garage 257 è la mia officina a Roma. Prima di OfficinAI gestivamo tutto tra carta, WhatsApp e memoria.
                Oggi ogni auto ha la sua scheda, i preventivi partono in pochi minuti e i clienti sanno quando passare a ritirare.
              </p>
              <blockquote className="mt-8 border-l-4 border-[#D4AF37] pl-5">
                <p className="text-white/90 italic">
                  "Ho costruito OfficinAI perché non trovavo un gestionale pensato da chi sta sotto le macchine. Adesso non tornerei indietro."
                </p>
                <footer className="mt-3 text-sm text-[#D4AF37] font-semibold">Daniele, titolare di Garage 257</footer>
              </blockquote>
            </AnimatedSection>
            <AnimatedSection delay={150}>
              <div className="rounded-3xl border border-[#D4AF37]/40 bg-[#D4AF37]/5 p-10 text-center">
                <div className="text-7xl sm:text-8xl font-extrabold gold-text">-50%</div>
                <p className="mt-4 text-lg font-semibold">di tempo speso nella burocrazia dell'officina</p>
                <p className="mt-2 text-sm text-white/60">preventivi, schede di lavoro, telefonate, scartoffie</p>
              </div>
            </AnimatedSection>
          </div>
        </div>
      </section>

      {/* ── 6. OFFERTA PRIMI 20 ── */}
      <section id="prezzi" className="py-20 sm:py-28 bg-neutral-950 border-y border-white/5">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <AnimatedSection className="text-center mb-12">
            <h2 className="text-3xl sm:text-5xl font-extrabold mb-6">
              Prezzo di lancio, <span className="gold-text">solo per le prime {POSTI_TOTALI} officine.</span>
            </h2>
            <p className="text-lg text-white/70 leading-relaxed max-w-3xl mx-auto">
              Le prime {POSTI_TOTALI} officine provano OfficinAI gratis per 1 mese, poi pagano 29 € al mese, bloccati per 12 mesi.
              Tutte le funzioni incluse, avvio seguito personalmente da me. Dopo i primi {POSTI_TOTALI}, il prezzo passa ai tre piani standard.
            </p>
            <p className="mt-5 inline-block rounded-2xl border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-5 py-3 text-base text-white/90">
              🏆 <strong className="text-[#D4AF37]">Porta 3 officine entro 3 mesi</strong> e i tuoi 29 € al mese restano bloccati <strong>per sempre</strong>.
            </p>
          </AnimatedSection>
          <AnimatedSection delay={100}>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {piani.map((p) => (
                <div
                  key={p.nome}
                  className={`rounded-2xl p-6 border ${p.evidenza ? 'border-[#D4AF37] bg-[#D4AF37]/10 shadow-lg shadow-[#D4AF37]/10' : 'border-white/10 bg-white/[0.03]'}`}
                >
                  <div className={`text-sm font-bold uppercase tracking-widest mb-3 ${p.evidenza ? 'text-[#D4AF37]' : 'text-white/60'}`}>{p.nome}</div>
                  <div className="text-3xl font-extrabold">{p.prezzo}</div>
                  <div className="text-sm text-white/60 h-5 mt-1">{p.nota}</div>
                  <div className="mt-5 pt-4 border-t border-white/10 text-sm text-white/70">
                    Annunci auto nella compravendita (in arrivo): <strong className="text-white">{p.annunci}</strong>
                  </div>
                </div>
              ))}
            </div>
          </AnimatedSection>
          <AnimatedSection delay={200} className="mt-12 text-center">
            <button onClick={onEnter} className={btnGold}>Blocca il prezzo di lancio →</button>
            <p className="mt-5 text-sm text-white/60">
              {lancioEsaurito ? (
                <strong className="text-[#D4AF37]">Posti di lancio esauriti</strong>
              ) : (
                <><strong className="text-[#D4AF37]">{POSTI_RIMASTI} posti su {POSTI_TOTALI}</strong> ancora disponibili</>
              )}
            </p>
          </AnimatedSection>
        </div>
      </section>

      {/* ── 7. CHIUSURA E CTA FINALE ── */}
      <section className="py-20 sm:py-28 relative overflow-hidden">
        <div className="absolute inset-0 hero-glow pointer-events-none" />
        <AnimatedSection className="relative max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="text-4xl sm:text-5xl font-extrabold mb-6">
            La tua officina, <span className="gold-text">più ordinata da domani.</span>
          </h2>
          <p className="text-lg text-white/70 leading-relaxed mb-10">
            1 mese gratis per le prime {POSTI_TOTALI} officine, poi 14 giorni di prova per tutti. Attivo in 24 ore, ti aiuto io
            a configurarlo, nessun contratto vincolante, disdici quando vuoi.
          </p>
          <button onClick={onEnter} className={btnGold}>Inizia ora →</button>
          <p className="mt-6 text-white/70">
            Preferisci parlarne? Scrivimi su WhatsApp:{' '}
            <a href={whatsappLink()} target="_blank" rel="noopener noreferrer" className="text-[#D4AF37] font-bold hover:underline">
              {WHATSAPP_LABEL}
            </a>
          </p>
        </AnimatedSection>
      </section>

      {/* ── CONTATTI ── */}
      <section id="contatti" className="py-16 sm:py-20 bg-neutral-950 border-t border-white/5">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <AnimatedSection className="text-center mb-10">
            <h2 className="text-3xl font-extrabold mb-3">Hai domande? Scrivimi.</h2>
            <p className="text-white/60">Compila il form oppure scrivimi direttamente su WhatsApp o via email.</p>
          </AnimatedSection>
          <AnimatedSection delay={100}>
            <form onSubmit={handleContactSubmit} className="border border-white/10 bg-white/[0.03] rounded-2xl p-6 sm:p-8 mb-6">
              <div className="grid sm:grid-cols-2 gap-4 mb-4">
                <div>
                  <label className="block text-sm font-semibold text-white/80 mb-1">Nome *</label>
                  <input type="text" value={contactForm.nome} onChange={(e) => setContactForm(f => ({ ...f, nome: e.target.value }))} required className={inputCls} placeholder="Il tuo nome" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-white/80 mb-1">Email *</label>
                  <input type="email" value={contactForm.email} onChange={(e) => setContactForm(f => ({ ...f, email: e.target.value }))} required className={inputCls} placeholder="email@esempio.it" />
                </div>
              </div>
              <div className="mb-4">
                <label className="block text-sm font-semibold text-white/80 mb-1">Telefono (opzionale)</label>
                <input type="tel" value={contactForm.telefono} onChange={(e) => setContactForm(f => ({ ...f, telefono: e.target.value }))} className={inputCls} placeholder="+39 ..." />
              </div>
              <div className="mb-5">
                <label className="block text-sm font-semibold text-white/80 mb-1">Messaggio *</label>
                <textarea value={contactForm.messaggio} onChange={(e) => setContactForm(f => ({ ...f, messaggio: e.target.value }))} required rows={4} className={`${inputCls} resize-none`} placeholder="Raccontami la tua officina..." />
              </div>
              {contactStatus === 'success' && (
                <div className="mb-4 p-3 bg-green-900/30 text-green-400 rounded-xl text-sm font-medium text-center">
                  Messaggio inviato! Ti rispondo presto.
                </div>
              )}
              {contactStatus === 'error' && (
                <div className="mb-4 p-3 bg-red-900/30 text-red-400 rounded-xl text-sm font-medium text-center">
                  Errore nell'invio. Riprova o scrivimi direttamente a info@myofficinai.it
                </div>
              )}
              <button
                type="submit"
                disabled={contactStatus === 'sending'}
                className="w-full py-3.5 bg-[#D4AF37] hover:bg-[#E5C158] text-black font-bold rounded-xl transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
              >
                {contactStatus === 'sending' ? 'Invio in corso...' : 'Invia messaggio'}
              </button>
            </form>
          </AnimatedSection>
          <AnimatedSection delay={200}>
            <div className="grid sm:grid-cols-2 gap-5">
              <a href={whatsappLink()} target="_blank" rel="noopener noreferrer" className="hover-lift flex items-center gap-5 p-6 border border-white/10 bg-white/[0.03] rounded-2xl hover:border-[#D4AF37]/50">
                <div className="w-12 h-12 bg-green-900/30 rounded-2xl flex items-center justify-center text-2xl shrink-0">💬</div>
                <div>
                  <div className="text-xs font-bold text-white/40 uppercase tracking-widest mb-1">WhatsApp</div>
                  <div className="text-lg font-extrabold text-[#D4AF37]">{WHATSAPP_LABEL}</div>
                </div>
              </a>
              <a href="mailto:info@myofficinai.it" className="hover-lift flex items-center gap-5 p-6 border border-white/10 bg-white/[0.03] rounded-2xl hover:border-[#D4AF37]/50">
                <div className="w-12 h-12 bg-white/10 rounded-2xl flex items-center justify-center text-2xl shrink-0">📧</div>
                <div>
                  <div className="text-xs font-bold text-white/40 uppercase tracking-widest mb-1">Email</div>
                  <div className="text-lg font-extrabold text-[#D4AF37]">info@myofficinai.it</div>
                </div>
              </a>
            </div>
          </AnimatedSection>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="bg-black border-t border-[#D4AF37]/20 py-8">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <img src="/icons/icon-192.png" alt="OfficinAI" className="w-8 h-8 rounded-lg object-cover" />
            <span className="text-sm font-bold">OfficinAI</span>
            <span className="text-xs text-white/30">·</span>
            <a href="mailto:info@myofficinai.it" className="text-xs text-white/50 hover:text-[#D4AF37] transition-colors">info@myofficinai.it</a>
            <span className="text-xs text-white/30">·</span>
            <a href={whatsappLink()} className="text-xs text-white/50 hover:text-[#D4AF37] transition-colors">WhatsApp {WHATSAPP_LABEL}</a>
          </div>
          <p className="text-xs text-white/40">© 2026 Daniele Bencivenga · OfficinAI · Made in Italy 🇮🇹</p>
        </div>
      </footer>
    </div>
  );
}
