import { useEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageEnChargement } from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useToast } from '../components/toastContext'
import { filled, fmt, frDate, hasProg, manquesObjectifs, manquesReconnaissance, MOD_LBL, MOD_REQ, MODALITES, missingTiles, NATURE_DEFAUT, nettoyerReconnaissance, num, pluriel, SECTIONS, sousTitreReconnaissance, STATUS, TILES, tileDone, visibleQs } from '../formations/catalogue'
import { compteConnecte } from '../compte/serviceCompte'
import AssistantBloc from '../formations/AssistantBloc'
import * as service from '../formations/donnees'
import FenetreRemplirIA from '../formations/FenetreRemplirIA'
import { A_COMPLETER, appliquerProposition, elementsARelire, evenementRelecture, MESSAGE_IA_INDISPONIBLE, messageARelire, MODIFIE, proposerFormation, QUIZ_IA_DISPONIBLE, remplacerBloc } from '../formations/serviceIA'
import SourceIa from '../formations/SourceIa'
import '../formations/formationIa.css'
import { useIaActive } from '../parametres/useIaActive'

// SCRUM-296 (RG4) : « Action de formation » cochée par défaut
const NOUVELLE = { id: null, ref: '', title: '', duree: '', modalite: 'Présentiel', organisme: '', prepare: '', version: 1, statut: 'brouillon', values: { nature_action: NATURE_DEFAUT }, others: [], sess: [], iaARelire: [], iaSources: {}, iaJournal: [] }
const copie = (x) => structuredClone(x)

// Nouvelle formation : organisme = centre du compte connecté, « Préparée par » = son prénom et son nom
// (le backend enregistre de toute façon ceux du compte connecté)
async function nouvelleFormation() {
  const compte = await compteConnecte()
  return { ...copie(NOUVELLE), organisme: compte?.organisme?.raison_sociale || '', prepare: `${compte?.prenom || ''} ${compte?.nom || ''}`.trim() }
}

// Aperçu de la réponse d'un bloc complet, affiché sur sa tuile
function apercuProgramme(vals) {
  const m = (vals.modules || []).filter((x) => (x.seq || '').trim())
  return m.length ? `${m.length} ${pluriel(m.length, 'séquence')} · ${fmt(m.reduce((a, x) => a + num(x.duree), 0))} h` : ''
}
function apercuReponse(q, v) {
  if (Array.isArray(v)) {
    const a = v.filter((x) => String(x).trim())
    return a.length > 2 ? `${a.slice(0, 2).join(', ')} +${a.length - 2}` : a.join(', ')
  }
  if (!String(v ?? '').trim()) return ''
  return q.kind === 'money' ? `${v} €` : String(v)
}
function apercu(t, vals, f) {
  for (const q of visibleQs(t, vals, f)) {
    const texte = q.kind === 'modules' ? apercuProgramme(vals) : apercuReponse(q, vals[q.k])
    if (texte) return texte
  }
  return ''
}

// RG22 : séquences dont des champs obligatoires sont vides
const sequencesIncompletes = (vals) => (vals.modules || [])
  .map((m, i) => ({ i, titre: String(m.seq || '').trim(), miss: MOD_REQ.filter((k) => !filled(m[k])).map((k) => MOD_LBL[k]) }))
  .filter((x) => x.miss.length)

// RG22 : programme incomplet en quittant l'étape ; « Compléter » amène sur le premier champ manquant
function ProgrammeIncompletDialog({ form, onCompleter, onQuitterSansProgramme }) {
  const seqs = sequencesIncompletes(form.values), nf = seqs.reduce((a, x) => a + x.miss.length, 0)
  const completer = (i = seqs[0].i) => {
    onCompleter()
    setTimeout(() => {
      const s = document.getElementById(`seq-${i}`)
      s?.scrollIntoView?.({ block: 'center' })
      s?.querySelector('.inp.err')?.focus({ preventScroll: true })
    }, 50)
  }
  return (
    <Modal onFermer={() => completer()}>
      <dialog open className="dialog dlg-warn" aria-modal="true" aria-labelledby="pg">
        <div className="dw-head"><span className="dw-ic"><Icone nom="alert" taille={24} /></span><div><h2 id="pg">Le programme n’est pas complet</h2><p>{nf} champ{nf > 1 ? 's' : ''} obligatoire{nf > 1 ? 's' : ''} à remplir dans {seqs.length} séquence{seqs.length > 1 ? 's' : ''}.</p></div></div>
        <div className="dw-alert" role="alert"><Icone nom="info" taille={20} /><span>Pour créer le programme, tous les champs marqués <b>*</b> doivent être remplis dans chaque séquence.</span></div>
        <p className="dw-lead">Champs manquants — cliquez sur une séquence pour la compléter :</p>
        <ul className="misslist one">
          {seqs.map((x) => (
            <li key={x.i}><button type="button" className="mi" onClick={() => completer(x.i)}>
              <span className="mi-ic"><Icone nom="programme" taille={18} /></span><span className="mi-t">Séquence {x.i + 1}{x.titre ? ` — ${x.titre}` : ''}<small>{x.miss.join(' · ')}</small></span><span className="mi-go">Compléter <Icone nom="arrow" taille={14} epaisseur={2.4} /></span>
            </button></li>
          ))}
        </ul>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onQuitterSansProgramme}>Quitter sans enregistrer le programme</button>
          <button type="button" className="btn btn-primary" autoFocus onClick={() => completer()}>Compléter le programme</button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-309 (RG8) : « Formation créée ✓ » ; la proposition du quiz ne s'affiche qu'avec SCRUM-311 (QUIZ_IA_DISPONIBLE)
function FormationCreeeDialog({ f, onFermer }) {
  const navigate = useNavigate()
  const n = (f.values?.objectifs || []).length
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog" aria-modal="true" aria-labelledby="dfc">
        <h2 id="dfc">Formation créée ✓</h2>
        <p>« {f.title} » est enregistrée et conforme.</p>
        {QUIZ_IA_DISPONIBLE && <p>Voulez-vous que l’IA prépare aussi le <b>quiz d’évaluation des acquis</b> à partir des {n} {pluriel(n, 'objectif')} ?</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onFermer}>{QUIZ_IA_DISPONIBLE ? 'Plus tard' : 'Fermer'}</button>
          {QUIZ_IA_DISPONIBLE && <button type="button" className="btn btn-ia" onClick={() => void navigate(`/bibliotheque/quiz/nouveau?ia=1&formation=${f.id}`)}>✨ Préparer le quiz</button>}
        </div>
      </dialog>
    </Modal>
  )
}

// Pop-up « Ajouter une information » (RG12 : titre obligatoire)
function AutreInfoDialog({ onAjouter, onAnnuler }) {
  const [titre, setTitre] = useState('')
  const [contenu, setContenu] = useState('')
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog" aria-modal="true" aria-labelledby="do"><form className="dialog-form" onSubmit={(e) => { e.preventDefault(); if (titre.trim()) onAjouter({ titre: titre.trim(), contenu: contenu.trim() || '—' }) }}>
        <h2 id="do">Ajouter une information</h2>
        <div className="field"><label className="lbl" htmlFor="o-t">Titre de l'information</label><input className="inp" id="o-t" placeholder="Ex. : Matériel à apporter" required autoFocus value={titre} onChange={(e) => setTitre(e.target.value)} /></div>
        <div className="field"><label className="lbl" htmlFor="o-c">Contenu</label><textarea className="inp" id="o-c" rows={4} placeholder="Ex. : Ordinateur portable avec Excel installé." value={contenu} onChange={(e) => setContenu(e.target.value)} /></div>
        <div className="foot"><button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button><button type="submit" className="btn btn-primary">Ajouter</button></div>
      </form></dialog>
    </Modal>
  )
}

// Chargement : formation existante ou nouvelle ; ?bloc= ouvre directement un bloc
function useFormationChargee(id, params, ouvrirBloc) {
  const navigate = useNavigate()
  const [form, setForm] = useState(null)
  const [instantane, setInstantane] = useState('')   // formulaire tel qu'enregistré, pour détecter les modifications (RG05)
  const [erreur, setErreur] = useState(null)         // formation inexistante ou d'un autre compte
  useEffect(() => {
    let actif = true
    const charger = id ? service.obtenirFormation(id) : nouvelleFormation()
    charger.then((f) => {
      if (!actif) return
      // SCRUM-23 : une formation archivée ne se modifie pas, on reste sur sa fiche
      if (f.statut === 'archivee') { navigate(`/formations/${f.id}`, { replace: true }); return }
      f.values = f.values || {}; f.others = f.others || []
      setForm(f); setInstantane(JSON.stringify(f))
      const bloc = TILES.findIndex((t) => t.id === params.get('bloc'))
      if (bloc >= 0) ouvrirBloc(bloc)
    }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [id, params, navigate, ouvrirBloc])
  return { form, setForm, instantane, erreur }
}

// RG05 : confirmation si on quitte la page (lien ou fermeture de l'onglet) avec des modifications non enregistrées
function useProtectionModifications(modifie, enregistre) {
  const bloqueur = useBlocker(({ currentLocation, nextLocation }) => modifie && !enregistre.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!modifie) return
    const avant = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', avant)
    return () => window.removeEventListener('beforeunload', avant)
  }, [modifie])
  return bloqueur
}

// SCRUM-308 : bandeau « Gagnez du temps avec l'IA » (nouvelle formation), puis ce que l'IA a préparé ; SCRUM-309 :
// « Tout accepter » tant qu'il reste des blocs à relire. Brouillon rouvert : le nom du document n'est plus connu.
function titreBandeau(contexte) {
  if (!contexte) return 'Blocs proposés par l’IA'
  const n = contexte.nbProposes
  return `L’IA a préparé ${n} ${pluriel(n, 'bloc')} à partir ${contexte.nomSource ? `de « ${contexte.nomSource} »` : 'de votre description'}`
}
function BandeauIa({ marques, contexte, onOuvrir, onToutAccepter }) {
  if (marques) {
    const n = marques.blocs.length
    return (
      <output className="ia-bandeau">
        <span className="ia-ico" aria-hidden="true"><Icone nom="etincelles" taille={20} /></span>
        <span className="ia-t"><b>{titreBandeau(contexte)}</b>
          <span>{n ? `${n} ${pluriel(n, 'bloc')} à relire (marqués ✨). Il reste 3 blocs à compléter par vous : Formateurs, Tarif et Indicateurs de résultats. Rien n’est enregistré tant que vous n’avez pas cliqué sur Valider.` : 'Tous les blocs proposés ont été relus.'}</span></span>
        {n > 0 && <span className="ia-actions"><button type="button" className="btn btn-ia-line" onClick={onToutAccepter}>Tout accepter</button></span>}
      </output>
    )
  }
  return (
    <section className="ia-bandeau" aria-labelledby="ia-bandeau-titre">
      <span className="ia-ico" aria-hidden="true"><Icone nom="etincelles" taille={20} /></span>
      <span className="ia-t"><b id="ia-bandeau-titre">Gagnez du temps avec l’IA</b>
        <span>Importez un ancien programme ou décrivez la formation en quelques phrases : l’IA remplit les blocs, vous relisez et validez.</span></span>
      <span className="ia-actions">
        <button type="button" className="btn btn-ia-line" onClick={() => onOuvrir('phrases')}>Décrire en quelques phrases</button>
        <button type="button" className="btn btn-ia" onClick={() => onOuvrir('document')}>✨ Importer un document</button>
      </span>
    </section>
  )
}

// SCRUM-308 : sous-titre d'une tuile après la proposition de l'IA (sinon celui du bloc) ; SCRUM-309 : « ✓ Validé »
function sousTitreTuile(t, marques, done, sous) {
  if (marques?.blocs.includes(t.id)) return { texte: '✨ Proposé · à relire' }
  if (marques && done) return { texte: '✓ Validé', classe: 'ia-valide' }
  if (marques && !done && A_COMPLETER[t.id]) return { texte: 'À compléter', classe: 'ia-a-completer' }
  return sous ? { texte: sous } : null
}

// Textes au singulier ou au pluriel selon le nombre de blocs manquants
function texteBlocsManquants(n) {
  return n > 1
    ? `${n} blocs manquent pour répondre aux exigences de l’audit Qualiopi. Complétez-les puis validez.`
    : `${n} bloc manque pour répondre aux exigences de l’audit Qualiopi. Complétez-le puis validez.`
}
function texteChampsARemplir(n) {
  return n > 1
    ? <><b>{n} champs restent à remplir.</b> Ils sont signalés avec un cadre en pointillés.</>
    : <><b>{n} champ reste à remplir.</b> Il est signalé avec un cadre en pointillés.</>
}

// SCRUM-110 (RG-110-8) : ce que liste la pop-up « Valider » : les blocs manquants (sans Objectifs, ni Programme tant
// qu'il n'est pas créé), puis « Aucun objectif », « Aucune séquence » et les objectifs ou séquences à relier
function aCompleter(form, miss) {
  const objectifs = manquesObjectifs(form.values), sansProgramme = !hasProg(form)
  const aucuneSequence = sansProgramme ? [{ cible: 'programme', texte: 'Aucune séquence dans le programme' }] : []
  return {
    blocs: miss.filter((t) => t.id !== 'objectifs' && !(t.id === 'programme' && sansProgramme)),
    lignes: [...objectifs.filter((x) => x.cible === 'objectifs'), ...aucuneSequence, ...objectifs.filter((x) => x.cible !== 'objectifs')],
    nbObjectifs: objectifs.length,
  }
}

// SCRUM-20 : tout est rempli sauf le programme (et rien à relier) : pop-up dédiée
const seulLeProgrammeManque = (form, miss, nbObjectifs) => !hasProg(form) && miss.every((t) => t.id === 'programme') && nbObjectifs === 0

// RG13 à RG15 : message affiché après la validation (SCRUM-110 : ou des objectifs et séquences à relier)
function messageValidation(f, nbManquants, nbObjectifs, edit) {
  if (nbManquants) return `« ${f.title} » est enregistrée comme incomplète : ${nbManquants} ${pluriel(nbManquants, 'bloc')} à compléter pour Qualiopi.`
  if (nbObjectifs) return `« ${f.title} » est enregistrée comme incomplète : des objectifs et des séquences sont à relier pour Qualiopi.`
  return edit ? `« ${f.title} » a été modifiée et validée.` : `« ${f.title} » est validée : toutes les informations Qualiopi sont renseignées.`
}

function FormationForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { state } = useLocation()
  const toast = useToast()
  const retour = state?.retour || '/formations'

  const [signaler, setSignaler] = useState(params.get('signaler') === '1') // blocs manquants en pointillés
  const [erreurBase, setErreurBase] = useState(false)
  const [assistant, setAssistant] = useState(null)   // index du bloc ouvert dans l'assistant
  const { form, setForm, instantane, erreur } = useFormationChargee(id, params, setAssistant)
  const [progErr, setProgErr] = useState(false)
  const [dialogue, setDialogue] = useState(null)
  const enregistre = useRef(false)
  const contenuRef = useRef(null)
  // SCRUM-308 : IA activée pour l'organisme, fenêtre ouverte (« document » ou « phrases »), blocs proposés et sources
  const iaActive = useIaActive()
  const [fenetreIa, setFenetreIa] = useState(null)
  // SCRUM-309 : nom du document, nombre de blocs proposés et demande gardée pour « Proposer une autre version » ;
  // champs modifiés par le gestionnaire (« Modifié par vous », RG5)
  const [contexteIa, setContexteIa] = useState(null)
  const [modifies, setModifies] = useState([])
  // Brouillon rouvert avec des blocs à relire : le bandeau reste affiché une fois les derniers validés
  const [relectureVue, setRelectureVue] = useState(false)
  const [modaliteChoisie, setModaliteChoisie] = useState(false) // RG8 : la modalité n'est envoyée à l'IA que si le gestionnaire l'a choisie

  const modifie = form !== null && JSON.stringify(form) !== instantane
  const bloqueur = useProtectionModifications(modifie, enregistre)

  if (!form) return <PageEnChargement erreur={erreur} texte="Chargement de la formation…" />

  const edit = !!form.id, vals = form.values
  const miss = missingTiles(form)
  // SCRUM-309 : blocs proposés et sources (enregistrés avec la formation) ; un bloc à relire ne compte pas comme complété
  const aRelire = form.iaARelire || []
  const marquesIa = contexteIa || aRelire.length || relectureVue ? { blocs: aRelire, sources: form.iaSources || {}, nomSource: contexteIa ? contexteIa.nomSource : undefined, modifies } : null
  const complet = (t) => tileDone(t, vals, form) && !aRelire.includes(t.id)
  const doneN = TILES.filter(complet).length, pct = Math.round((doneN / TILES.length) * 100)
  const codeSource = (k) => (modifies.includes(k) ? MODIFIE : form.iaSources?.[k])
  // SCRUM-110 (RG-110-8) : la pop-up « Valider » liste aussi les objectifs et séquences à relier
  const aValider = aCompleter(form, miss), incomplet = miss.length > 0 || aValider.nbObjectifs > 0
  // SCRUM-309 (RG5) : un champ proposé modifié par le gestionnaire perd sa source IA (« Modifié par vous »)
  const marquerModifie = (k) => {
    if (!form.iaSources?.[k]) return
    setModifies((m) => (m.includes(k) ? m : [...m, k]))
    setForm((f) => { const iaSources = { ...f.iaSources }; delete iaSources[k]; return { ...f, iaSources } })
  }
  const maj = (champs) => setForm((f) => ({ ...f, ...champs }))
  // SCRUM-296 (RG3, RG5) : changer de type de reconnaissance ou de modalité vide les réponses qui ne servent plus
  const majValeur = (k, v) => { marquerModifie(k); setForm((f) => ({ ...f, values: nettoyerReconnaissance({ ...f.values, [k]: v }, f) })) }
  const majModalite = (modalite) => { setModaliteChoisie(true); setForm((f) => ({ ...f, modalite, values: nettoyerReconnaissance(f.values, { ...f, modalite }) })) }
  // SCRUM-308 : la proposition remplit le formulaire, sans rien enregistrer (RG9)
  const recevoirProposition = (p, demande) => {
    const { form: suite, contexte } = appliquerProposition(form, p)
    setForm(suite); setContexteIa({ ...contexte, demande }); setModifies([]); setFenetreIa(null)
  }
  // SCRUM-309 : « Valider ce bloc » et « Tout accepter » (RG3, RG4) ; journalisés à l'enregistrement
  const validerBlocs = (blocs, action) => {
    setRelectureVue(true)
    setForm((f) => ({ ...f, iaARelire: f.iaARelire.filter((b) => !blocs.includes(b)), iaJournal: [...(f.iaJournal || []), evenementRelecture(action, blocs)] }))
  }
  const toutAccepter = () => { validerBlocs(aRelire, 'TOUT_ACCEPTER'); toast('Blocs proposés acceptés') }
  // SCRUM-309 (RG2) : une autre version d'un bloc, avec le document ou le texte d'origine gardé dans la page
  const autreVersion = async (bloc) => {
    try {
      const p = await proposerFormation({ ...contexteIa.demande, form, modaliteChoisie, bloc })
      const suite = remplacerBloc(form, bloc, p)
      if (!suite) { toast('L’IA n’a pas proposé d’autre version pour ce bloc.'); return }
      const cles = new Set([...Object.keys(p.valeurs), ...(bloc === 'objectifs' ? ['objectifs'] : [])])
      setForm(suite); setModifies((m) => m.filter((k) => !cles.has(k)))
    } catch (e) {
      toast(e.champs ? Object.values(e.champs)[0] : e.message || MESSAGE_IA_INDISPONIBLE)
    }
  }

  // ---------- Assistant ----------
  const ouvrirBloc = (i) => { setProgErr(false); setAssistant(i) }
  // RG22 : en quittant le programme (Suivant, Précédent, Terminer, fermeture), les champs obligatoires sont contrôlés
  const garde = (suite) => {
    if (TILES[assistant]?.id === 'programme' && sequencesIncompletes(form.values).length) { setDialogue({ type: 'programme', suite }); return }
    suite()
  }
  const allerBloc = (i) => garde(() => ouvrirBloc(i))
  const fermerAssistant = () => garde(() => { setAssistant(null); setProgErr(false) })

  // ---------- Enregistrement ----------
  const persister = async (statut, message, options = {}) => {
    try {
      const f = await service.enregistrerFormation(form, statut, options)
      enregistre.current = true
      // SCRUM-309 (RG8) : formation préparée avec l'IA et validée : « Formation créée ✓ »
      if (marquesIa && f.statut === 'validee') { setDialogue({ type: 'creee', f }); return }
      // SCRUM-22 : un brouillon n'a pas de fiche, on revient à la liste
      void navigate(edit && f.statut !== 'brouillon' ? retour : '/formations')
      toast(message(f))
    } catch (e) {
      // SCRUM-20 : même intitulé qu'une autre formation, « Valider quand même » ou « Annuler »
      if (e.code === 'INTITULE_EXISTANT') setDialogue({ type: 'doublon', statut, message })
      else toast(e.message)
    }
  }
  const baseOk = () => form.title.trim() && num(form.duree) > 0 && form.modalite
  // RG02 : en brouillon, seul l'intitulé est obligatoire
  const brouillon = () => {
    if (!form.title.trim()) { setErreurBase(true); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    void persister('brouillon', (f) => `« ${f.title} » est enregistrée en brouillon.`)
  }
  // RG13 à RG15 : validée si tout est complet, sinon pop-up puis « Incomplète selon Qualiopi »
  const terminerValidation = () => void persister(incomplet ? 'incomplete' : 'validee', (f) => messageValidation(f, miss.length, aValider.nbObjectifs, edit))
  const valider = () => {
    if (!baseOk()) { setErreurBase(true); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    // SCRUM-309 (RG6) : formation préparée avec l'IA : rien n'est envoyé tant qu'un bloc est à relire ou à compléter
    const restants = marquesIa ? elementsARelire(form, miss) : 0
    if (restants) { toast(messageARelire(restants)); return }
    // SCRUM-20 : seul le programme manque, pop-up dédiée ; sinon la liste de ce qui manque (blocs, objectifs, séquences)
    if (seulLeProgrammeManque(form, miss, aValider.nbObjectifs)) setDialogue({ type: 'sansProgramme' })
    else if (incomplet) setDialogue({ type: 'valider' })
    else terminerValidation()
  }
  const creerProgramme = () => { setDialogue(null); ouvrirBloc(TILES.findIndex((t) => t.id === 'programme')) }
  // SCRUM-20 : « Programme non créé » dans la liste des blocs manquants
  const nomBloc = (t) => (t.id === 'programme' && !hasProg(form) ? 'Programme non créé' : t.title)
  const quitter = () => { if (modifie) setDialogue({ type: 'quitter' }); else void navigate(retour) }

  const tErr = erreurBase && !form.title.trim(), dErr = erreurBase && num(form.duree) <= 0

  return (
    <div className="wrap">
      <div>
        <div className="topnav">
          <button type="button" className="back-btn" onClick={quitter}><Icone nom="back" taille={18} epaisseur={2.4} /><span>Retour</span></button>
          <nav className="crumb" aria-label="Fil d'Ariane"><button type="button" className="crumb-link" onClick={quitter}>Formations</button><span aria-hidden="true">›</span><span>{edit ? 'Modifier' : 'Nouvelle formation'}</span></nav>
        </div>
        <div className="page-head" style={{ marginTop: 6 }}>
          <h1>{edit ? (form.title || 'Modifier la formation') : 'Nouvelle formation'}</h1>
          {edit && <span className={`pill ${STATUS[form.statut][1]}`}>{STATUS[form.statut][0]}</span>}
        </div>
      </div>

      {erreurBase && (tErr || dErr) && <div className="banner err" role="alert"><Icone nom="info" taille={20} /><span><b>Impossible de valider.</b> Renseignez l'intitulé et une durée supérieure à 0.</span></div>}
      {edit && form.statut === 'incomplete' && miss.length > 0 && (
        <div className="dw-alert" style={{ marginTop: 0 }}><Icone nom="info" taille={20} /><span><b>Formation incomplète :</b> {texteBlocsManquants(miss.length)}</span></div>
      )}

      {((!edit && iaActive) || marquesIa) && <BandeauIa marques={marquesIa} contexte={contexteIa} onOuvrir={setFenetreIa} onToutAccepter={toutAccepter} />}

      <section className="card sec" aria-labelledby="h-base">
        <div className="sec-head"><h2 id="h-base">Informations de base</h2></div>
        <div className="ident" aria-label="Identification de la fiche">
          <span><b>Référence</b> {form.ref || 'attribuée à l’enregistrement'}</span>
          <span><b>Version</b> {form.version || 1}</span>
          <span><b>Organisme</b> {form.organisme || '—'}</span>
          <span><b>Préparée par</b> {form.prepare || '—'}</span>
          {form.created && <span><b>Créée le</b> {frDate(form.created)}</span>}
          {form.maj && <span><b>Mise à jour le</b> {frDate(form.maj)}</span>}
        </div>
        <div className="grid-base">
          <div className="field full">
            <label className="lbl" htmlFor="f-title">Intitulé de la formation <span className="req">*</span><SourceIa code={codeSource('intitule')} nomSource={marquesIa?.nomSource} /></label>
            <input className={`inp ${tErr ? 'err' : ''} ${form.iaSources?.intitule ? 'ia-propose' : ''}`} id="f-title" value={form.title} placeholder="Ex. : Management d'équipe — niveau 2" onChange={(e) => { marquerModifie('intitule'); maj({ title: e.target.value }) }} />
            {tErr && <span className="errtxt">Ce champ est obligatoire.</span>}
          </div>
          <div className="field">
            <label className="lbl" htmlFor="f-duree">Durée (en heures) <span className="req">*</span><SourceIa code={codeSource('duree_heures')} nomSource={marquesIa?.nomSource} /></label>
            <input className={`inp ${dErr ? 'err' : ''} ${form.iaSources?.duree_heures ? 'ia-propose' : ''}`} id="f-duree" inputMode="decimal" value={form.duree} placeholder="Ex. : 14" onChange={(e) => { marquerModifie('duree_heures'); maj({ duree: e.target.value }) }} />
            {dErr && <span className="errtxt">Indiquez une durée supérieure à 0.</span>}
          </div>
          <div className="field" style={{ gridColumn: 'span 2', minWidth: 0 }}>
            <span className="lbl" id="l-mod">Modalité <span className="req">*</span></span>
            <div className="radios" role="radiogroup" aria-labelledby="l-mod">
              {MODALITES.map((m) => <label className="radio" key={m}><input type="radio" name="modalite" value={m} checked={form.modalite === m} onChange={() => majModalite(m)} />{m}</label>)}
            </div>
          </div>
        </div>
      </section>

      <section className="card sec" aria-labelledby="h-cont" ref={contenuRef}>
        <div className="sec-head">
          <div><h2 id="h-cont">Contenu de la formation</h2><p className="sub" style={{ marginTop: 4 }}>{doneN === TILES.length ? 'Tout est rempli, votre formation est prête à être validée.' : 'Cliquez sur un bloc pour le remplir. Vos réponses sont gardées à chaque étape.'}</p></div>
          <div className="prog" aria-label={`${doneN} blocs complétés sur ${TILES.length}`}><div className="prog-t"><b>{doneN}</b> / {TILES.length} blocs complétés</div><div className="prog-bar"><i style={{ width: `${pct}%` }}></i></div></div>
        </div>
        {signaler && miss.length > 0 && !(edit && form.statut === 'incomplete') && (
          <output className="banner warn">{texteChampsARemplir(miss.length)}</output>
        )}
        {/* RG07 : les blocs en 3 parties (le programme a son propre bouton) */}
        {SECTIONS.map((nom, si) => {
          const ts = TILES.filter((t) => t.sec === si && t.id !== 'programme'), dn = ts.filter(complet).length
          return (
            <div className={`tgroup acc${si}`} key={nom}>
              <div className="tg-head"><h3><span className="tg-n">{si + 1}</span>{nom}</h3><span className="tg-line" aria-hidden="true"></span><span className={`tg-c ${dn === ts.length ? 'ok' : ''}`}>{dn} / {ts.length}</span></div>
              <div className="tiles">
                {ts.map((t) => {
                  const done = tileDone(t, vals, form), pv = done ? apercu(t, vals, form) : ''
                  // SCRUM-296 (RG6) : « À compléter » ou le type de reconnaissance choisi
                  // SCRUM-308 : « ✨ Proposé · à relire », « À compléter » (Formateurs, Tarif, Indicateurs de résultats)
                  const sous = sousTitreTuile(t, marquesIa, done, t.id === 'suivi' ? sousTitreReconnaissance(vals, form) : '')
                  const propose = !!marquesIa?.blocs.includes(t.id)
                  let etat = done ? 'complété' : 'à remplir'
                  if (propose) etat = 'proposé par l’IA, à relire'
                  else if (marquesIa && done) etat = 'validé'
                  return (
                    <button type="button" key={t.id} data-tile={t.id} className={`tile acc${t.sec} ${done && !propose ? 'done' : ''} ${propose ? 'ia' : ''} ${marquesIa && done && !propose ? 'ia-valide' : ''} ${!done && signaler ? 'flag' : ''}`} aria-label={`${t.title} : ${etat}`} title={pv || undefined} onClick={() => ouvrirBloc(TILES.indexOf(t))}>
                      <span className="ti"><Icone nom={t.id} taille={22} /></span><span className="tn">{t.title}{sous && <small className={sous.classe}>{sous.texte}</small>}</span>
                      {done && !propose && <span className="tick" aria-hidden="true"><Icone nom="check" taille={12} epaisseur={3.4} /></span>}
                    </button>
                  )
                })}
                {si === 2 && <button type="button" className="tile acc2" onClick={() => setDialogue({ type: 'autre' })}><span className="ti"><Icone nom="plus" taille={22} epaisseur={2.4} /></span><span className="tn">Ajouter une autre information</span></button>}
              </div>
            </div>
          )
        })}
      </section>

      <section className="card sec" aria-label="Programme et autres informations">
        {/* RG17 : le programme se crée avec le bouton « Créer un programme » */}
        <button type="button" className="prog-cta" onClick={() => ouvrirBloc(TILES.findIndex((t) => t.id === 'programme'))}>
          <span className="pc-ic"><Icone nom="programme" taille={24} epaisseur={2.2} /></span>
          <span className="pc-t"><b>Créer un programme</b><small>{apercu(TILES.find((t) => t.id === 'programme'), vals, form) || 'Le déroulé de la formation, séquence par séquence, relié aux objectifs.'}</small></span>
          <span className="pc-go"><Icone nom="arrow" taille={20} epaisseur={2.4} /></span>
        </button>
        {form.others.length > 0 && (
          <div className="others">
            {form.others.map((o, i) => (
              <div className="other" key={`${o.titre}-${o.contenu}`}>
                <span className="ti"><Icone nom="doc" taille={20} /></span><div><b>{o.titre}</b><span>{o.contenu}</span></div>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Retirer ${o.titre}`} onClick={() => maj({ others: form.others.filter((_, j) => j !== i) })}><Icone nom="x" taille={16} /></button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="actionbar">
        <button type="button" className="btn btn-ghost" onClick={quitter}><Icone nom="x" taille={18} epaisseur={2.2} />Quitter sans sauvegarder</button>
        <div className="r">
          <button type="button" className="btn btn-outline" onClick={brouillon}>Enregistrer en brouillon</button>
          <button type="button" className="btn btn-primary" onClick={valider}><Icone nom="check" taille={18} epaisseur={2.6} />Valider</button>
        </div>
      </div>

      {assistant !== null && !dialogue && (
        <AssistantBloc form={form} index={assistant} progErr={progErr} onValeur={majValeur} onAller={allerBloc} onFermer={fermerAssistant}
          onSequences={(modules) => majValeur('modules', modules)}
          onObjectifs={(objectifs, modules) => { marquerModifie('objectifs'); setForm((f) => ({ ...f, values: { ...f.values, objectifs, modules } })) }} marques={marquesIa}
          onValiderBloc={(bloc) => validerBlocs([bloc], 'VALIDER_BLOC')} onAutreVersion={contexteIa?.demande ? autreVersion : undefined} />
      )}

      {fenetreIa && (
        <FenetreRemplirIA modeInitial={fenetreIa} form={form} modaliteChoisie={modaliteChoisie} onFermer={() => setFenetreIa(null)}
          onProposition={recevoirProposition} onIndisponible={(message) => { setFenetreIa(null); toast(message) }} />
      )}

      {/* SCRUM-309 (RG8) : formation créée avec l'IA ; « ✨ Préparer le quiz » arrive avec SCRUM-311 */}
      {dialogue?.type === 'creee' && <FormationCreeeDialog f={dialogue.f} onFermer={() => { setDialogue(null); void navigate('/formations') }} />}

      {dialogue?.type === 'autre' && <AutreInfoDialog onAnnuler={() => setDialogue(null)} onAjouter={(o) => { maj({ others: [...form.others, o] }); setDialogue(null) }} />}

      {/* RG14 : liste de ce qui manque, « Compléter » ou « Valider quand même » ; SCRUM-110 (RG-110-8) : objectifs et
          séquences à relier, « Aucune séquence dans le programme » à la place du bloc Programme */}
      {dialogue?.type === 'valider' && (
        <Modal onFermer={() => setDialogue(null)} classeFond="ov-valid">
          <dialog open className="dialog dlg-warn" aria-modal="true" aria-labelledby="dv">
            <div className="dw-head"><span className="dw-ic"><Icone nom="alert" taille={24} /></span><div><h2 id="dv">Il manque des informations pour Qualiopi</h2><p>Vous pouvez compléter la formation maintenant, ou la valider quand même.</p></div></div>
            <div className="dw-alert" role="alert"><Icone nom="info" taille={20} /><span>Si vous validez maintenant, la formation sera enregistrée avec le statut <b>« Incomplète selon Qualiopi »</b>.</span></div>
            <p className="dw-lead">À compléter — cliquez sur une ligne pour la corriger :</p>
            <ul className="misslist one">
              {aValider.blocs.map((t) => [
                <li key={t.id}><button type="button" className="mi" onClick={() => { setDialogue(null); ouvrirBloc(TILES.indexOf(t)) }}>
                  <span className="mi-ic"><Icone nom={t.id} taille={18} /></span><span className="mi-t">{nomBloc(t)}</span><span className="mi-go">Remplir <Icone nom="arrow" taille={14} epaisseur={2.4} /></span>
                </button></li>,
                // SCRUM-296 (RG8) : sous le bloc « Reconnaissance et document remis », le détail de ce qui manque
                ...(t.id === 'suivi' ? manquesReconnaissance(vals, form) : []).map((texte) => (
                  <li key={texte}><button type="button" className="mi" onClick={() => { setDialogue(null); ouvrirBloc(TILES.indexOf(t)) }}>
                    <span className="mi-ic"><Icone nom="alert" taille={18} /></span><span className="mi-t">{texte}</span><span className="mi-go">Compléter <Icone nom="arrow" taille={14} epaisseur={2.4} /></span>
                  </button></li>
                )),
              ])}
              {aValider.lignes.map((x) => (
                <li key={x.texte}><button type="button" className="mi" onClick={() => { setDialogue(null); ouvrirBloc(TILES.findIndex((t) => t.id === x.cible)) }}>
                  <span className="mi-ic"><Icone nom="alert" taille={18} /></span><span className="mi-t">{x.texte}</span><span className="mi-go">Compléter <Icone nom="arrow" taille={14} epaisseur={2.4} /></span>
                </button></li>
              ))}
            </ul>
            <div className="foot">
              <button type="button" className="btn btn-line" onClick={() => { setDialogue(null); terminerValidation() }}>Valider quand même</button>
              <button type="button" className="btn btn-primary" autoFocus onClick={() => { setDialogue(null); setSignaler(true); contenuRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }) }}>Compléter la formation</button>
            </div>
          </dialog>
        </Modal>
      )}

      {/* SCRUM-20 : tout est rempli sauf le programme */}
      {dialogue?.type === 'sansProgramme' && (
        <Modal onFermer={() => setDialogue(null)} classeFond="ov-valid">
          <dialog open className="dialog dlg-warn" aria-modal="true" aria-labelledby="dsp">
            <div className="dw-head"><span className="dw-ic"><Icone nom="programme" taille={24} /></span><div><h2 id="dsp">Le programme n’est pas encore créé</h2><p>« {form.title} »</p></div></div>
            <div className="dw-alert" role="alert"><Icone nom="info" taille={20} /><span>Tous les autres blocs sont remplis. Sans programme, la formation sera enregistrée avec le statut <b>« Incomplète »</b>.</span></div>
            <div className="foot">
              <button type="button" className="btn btn-line" onClick={() => setDialogue(null)}>Annuler</button>
              <button type="button" className="btn btn-line" onClick={() => { setDialogue(null); terminerValidation() }}>Valider quand même</button>
              <button type="button" className="btn btn-primary" autoFocus onClick={creerProgramme}><Icone nom="plus" taille={16} epaisseur={2.4} />Créer le programme</button>
            </div>
          </dialog>
        </Modal>
      )}

      {/* SCRUM-20 : une autre formation porte déjà cet intitulé */}
      {dialogue?.type === 'doublon' && (
        <Modal onFermer={() => setDialogue(null)}>
          <dialog open className="dialog dlg-warn" aria-modal="true" aria-labelledby="ddb">
            <div className="dw-head"><span className="dw-ic"><Icone nom="alert" taille={24} /></span><div><h2 id="ddb">Une formation portant le même nom existe déjà</h2><p>« {form.title} »</p></div></div>
            <div className="dw-alert" role="alert"><Icone nom="info" taille={20} /><span>Vérifiez qu’il ne s’agit pas d’un doublon avant de continuer.</span></div>
            <div className="foot">
              <button type="button" className="btn btn-line" autoFocus onClick={() => setDialogue(null)}>Annuler</button>
              <button type="button" className="btn btn-primary" onClick={() => { const { statut, message } = dialogue; setDialogue(null); void persister(statut, message, { doublonAccepte: true }) }}>
                {dialogue.statut === 'brouillon' ? 'Enregistrer quand même' : 'Valider quand même'}
              </button>
            </div>
          </dialog>
        </Modal>
      )}

      {/* RG22 : programme incomplet en quittant l'étape */}
      {dialogue?.type === 'programme' && (
        <ProgrammeIncompletDialog form={form}
          onCompleter={() => { setDialogue(null); setProgErr(true) }}
          onQuitterSansProgramme={() => { majValeur('modules', (form.values.modules || []).filter((m) => MOD_REQ.every((k) => filled(m[k])))); setDialogue(null); setProgErr(false); setAssistant(null) }} />
      )}

      {/* RG05 : quitter avec des modifications non enregistrées */}
      {(dialogue?.type === 'quitter' || bloqueur.state === 'blocked') && (
        <ConfirmDialog titre="Quitter sans sauvegarder ?" texte="Vos modifications seront perdues. Pour les garder, enregistrez la formation en brouillon."
          action="Quitter sans sauvegarder" danger icone="x" fondIcone="var(--danger-soft)" couleurIcone="var(--danger)"
          onAnnuler={() => { setDialogue(null); if (bloqueur.state === 'blocked') bloqueur.reset() }}
          onOk={() => { setDialogue(null); enregistre.current = true; if (bloqueur.state === 'blocked') bloqueur.proceed(); else void navigate(retour) }} />
      )}
    </div>
  )
}

export default FormationForm
