import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import { EnTetePage } from '../components/EnTetePage'
import Icone from '../components/Icone'
import { ConfirmDialog } from '../components/Modal'
import { useToast } from '../components/toastContext'
import { pluriel } from '../formations/catalogue'
import CarteFormation, { LigneFormation } from '../formations/CarteFormation'
import { SuppressionDialog } from '../formations/Dialogues'
import * as service from '../formations/donnees'
import { correspond, dansOnglet, deuxNoms, ONGLETS, synthese, themesPresents, trier } from '../formations/listeFormations'
import { themeDe } from '../formations/themes'
import '../styles/formations-liste.css'

// Cadre de synthèse : formations prêtes, pastilles (sans les archivées) et, s'il y en a, les formations à compléter
function Synthese({ formations, onCompleter }) {
  const s = synthese(formations)
  const n = s.aCompleter.length
  const pastilles = [['formations', s.formations, pluriel(s.formations, 'formation')], ['validees', s.validees, pluriel(s.validees, 'validée')],
    ['sessions', s.sessions, pluriel(s.sessions, 'session')]]
  return (
    <section className="fl-synthese" aria-labelledby="fl-synthese-titre">
      <div>
        <h2 id="fl-synthese-titre">{s.phrase}</h2>
        <ul className="fl-pastilles">
          {/* Sessions : texte court ; « en cours ou à venir » au survol et pour les lecteurs d'écran */}
          {pastilles.map(([cle, nombre, libelle]) => (
            <li key={cle} className={`fl-pastille fl-p-${cle}`} title={cle === 'sessions' ? `${libelle} en cours ou à venir` : undefined}>
              <b>{nombre}</b> {libelle}{cle === 'sessions' && <span className="fl-sr"> en cours ou à venir</span>}
            </li>
          ))}
        </ul>
      </div>
      {n > 0 && (
        <div className="fl-a-completer">
          <b className="fl-a-completer-n">{n}</b>{' '}
          <div className="fl-a-completer-texte">
            <span className="fl-a-completer-titre">{pluriel(n, 'Formation')} à compléter</span>{' '}
            <span className="fl-a-completer-noms" title={s.aCompleter.map((f) => f.title).join(', ')}>{deuxNoms(s.aCompleter.map((f) => f.title))}</span>
          </div>{' '}
          <button type="button" className="fl-btn-completer" onClick={() => onCompleter(s.aCompleter)}>Compléter<Icone nom="arrow" taille={16} epaisseur={2.2} /></button>
        </div>
      )}
    </section>
  )
}

function FormationsListe() {
  const navigate = useNavigate()
  const toast = useToast()
  const [formations, setFormations] = useState(null)
  // SCRUM-283 : onglet de départ passé par la navigation (« Compléter » du tableau de bord : formations à compléter)
  const filtreDemande = useLocation().state?.filtre
  const [onglet, setOnglet] = useState(ONGLETS.some(([k]) => k === filtreDemande) ? filtreDemande : 'all')
  const [recherche, setRecherche] = useState('')
  const [theme, setTheme] = useState('')
  const [vue, setVue] = useState('cartes')
  const [menu, setMenu] = useState(null)        // id de la formation dont le menu « ··· » est ouvert
  const [dialogue, setDialogue] = useState(null) // { type, formation }

  const [erreur, setErreur] = useState(null)
  const recharger = useCallback(() => service.listerFormations().then((l) => { setFormations(l); setErreur(null) }).catch(setErreur), [])
  useEffect(() => { void recharger() }, [recharger])

  // Un clic en dehors du menu ouvert le referme
  useEffect(() => {
    if (menu === null) return
    const fermer = (e) => { if (!e.target.closest('[data-menu], .menu-pop')) setMenu(null) }
    document.addEventListener('mousedown', fermer)
    return () => document.removeEventListener('mousedown', fermer)
  }, [menu])

  const fermerDialogue = () => setDialogue(null)
  const ouvrirFormulaire = (f, params = {}) => {
    const q = new URLSearchParams(params).toString()
    const suite = q ? '?' + q : ''
    void navigate(`/formations/${f.id}/modifier${suite}`)
  }
  const toutAfficher = () => { setOnglet('all'); setRecherche(''); setTheme('') }

  // Exécute une action du service, recharge la liste et affiche le message
  const executer = async (promesse, message) => {
    try {
      await promesse
      setDialogue(null)
      await recharger()
      if (message) toast(message)
    } catch (e) {
      toast(e.message)
    }
  }

  const onAction = (nom, f) => {
    setMenu(null)
    switch (nom) {
      case 'voir': return navigate(`/formations/${f.id}`)
      // Les blocs manquants sont signalés (sauf pour une formation validée)
      case 'saisir': return ouvrirFormulaire(f, f.statut !== 'validee' ? { signaler: 1 } : {})
      case 'modifier': return ouvrirFormulaire(f)
      case 'creerProgramme': return ouvrirFormulaire(f, { bloc: 'programme', signaler: 1 })
      // SCRUM-23
      case 'archiver': return setDialogue({ type: 'archiver', formation: f })
      case 'restaurer': return executer(service.restaurer(f.id), `« ${f.title} » est restaurée en brouillon.`)
      // Une formation qui a des sessions doit d'abord être archivée
      case 'supprimer': return setDialogue({ type: (f.sess || []).length > 0 && f.statut !== 'archivee' ? 'suppressionImpossible' : 'supprimer', formation: f })
      default: return undefined
    }
  }
  // « Compléter » du cadre : une seule formation à compléter s'ouvre ; plusieurs : onglet « À compléter »
  const completer = (aCompleter) => {
    if (aCompleter.length === 1) return onAction('saisir', aCompleter[0])
    setOnglet('incomplete'); setRecherche(''); setTheme('')
    return undefined
  }

  if (formations === null) {
    return <div className="wrap">{erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement des formations…</p>}</div>
  }

  // Titre et « Créer une formation » sous la barre du haut (la cloche et le profil restent dans la barre)
  const entete = (
    <EnTetePage titre="Formations" dansLaPage>
      {formations.length > 0 && <button type="button" className="btn btn-primary" onClick={() => navigate('/formations/nouvelle')}><Icone nom="plus" taille={18} epaisseur={2.4} />Créer une formation</button>}
    </EnTetePage>
  )
  const lienDemo = service.modeDemo && (
    <p className="demo-note">Démo : <button type="button" className="reset" onClick={() => executer(service.chargerExemples(), 'Formations d’exemple chargées.')}>charger des exemples</button>
      {' · '}<button type="button" className="reset" onClick={() => setDialogue({ type: 'vider' })}>vider</button></p>
  )

  const f = dialogue?.formation
  const dialogues = dialogue && <>
    {dialogue.type === 'archiver' && <ConfirmDialog titre={`Archiver « ${f.title} » ?`} texte="Elle n'apparaîtra plus dans « Toutes ». Vous la retrouverez dans le filtre « Archivées » et pourrez la restaurer à tout moment."
      action="Archiver" icone="box" fondIcone="var(--brand-soft)" couleurIcone="var(--brand-text)" onAnnuler={fermerDialogue} onOk={() => executer(service.archiver(f.id), `« ${f.title} » est archivée.`)} />}
    {dialogue.type === 'suppressionImpossible' && <ConfirmDialog titre="Suppression impossible" texte={`Cette formation a ${f.sess.length} session${f.sess.length > 1 ? 's' : ''} : elle doit d'abord être archivée. Archivée, elle n'est plus proposée mais son historique est conservé.`}
      action="Archiver la formation" icone="trash" fondIcone="var(--warn-soft)" couleurIcone="var(--warn)" onAnnuler={fermerDialogue} onOk={() => executer(service.archiver(f.id), `« ${f.title} » est archivée.`)} />}
    {dialogue.type === 'supprimer' && <SuppressionDialog formation={f} onAnnuler={fermerDialogue} onSupprimer={() => executer(service.supprimer(f.id), `« ${f.title} » a été supprimée.`)} />}
    {dialogue.type === 'vider' &&<ConfirmDialog titre="Vider la démo ?" texte="Toutes les formations de la démo sont supprimées. Vous revenez à l'écran de départ, sans aucune formation."
      action="Vider la démo" icone="restore" fondIcone="var(--brand-soft)" couleurIcone="var(--brand-text)" onAnnuler={fermerDialogue}
      onOk={() => { toutAfficher(); void executer(service.viderDemo(), 'La démo est vide : vous pouvez créer votre première formation.') }} />}
  </>

  // Aucune formation : écran d'accueil
  if (formations.length === 0) {
    return (
      <div className="wrap">
        {entete}
        <div className="card empty-hero">
          <span className="eh-k">Aucune formation créée pour le moment</span>
          <h2>Créez votre première formation</h2>
          <p className="sub">Construisez votre catalogue et rassemblez, pour chaque formation, toutes les informations attendues lors de l’audit Qualiopi.</p>
          <ul className="eh-feats">
            <li><span className="ef-ic"><Icone nom="doc" taille={20} /></span><b>Une fiche complète</b></li>
            <li><span className="ef-ic"><Icone nom="programme" taille={20} /></span><b>Un programme structuré</b></li>
            <li><span className="ef-ic"><Icone nom="check" taille={20} epaisseur={2.4} /></span><b>Un suivi clair</b></li>
          </ul>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/formations/nouvelle')}><Icone nom="plus" taille={18} epaisseur={2.4} />Créer une formation</button>
        </div>
        {lienDemo}
        {dialogues}
      </div>
    )
  }

  const compteurs = Object.fromEntries(ONGLETS.map(([k]) => [k, formations.filter((x) => dansOnglet(x, k)).length]))
  const affichees = trier(formations.filter((x) => dansOnglet(x, onglet) && correspond(x, recherche) && (!theme || themeDe(x.title) === theme)))
  const proprietes = (x) => ({ f: x, menuOuvert: menu === x.id, onMenu: (id) => setMenu(menu === id ? null : id), onAction })

  let contenu = (
    <div className="fl-vide">
      <h2>Aucune formation ici</h2>
      <p>Changez de filtre ou affichez toutes les formations.</p>
      <button type="button" className="btn btn-line" onClick={toutAfficher}>Tout afficher</button>
    </div>
  )
  if (affichees.length && vue === 'cartes') contenu = <div className="fl-grille">{affichees.map((x) => <CarteFormation key={x.id} {...proprietes(x)} />)}</div>
  else if (affichees.length) {
    contenu = (
      <div className="fl-liste-zone">
        <table className="fl-liste">
          <thead><tr>{['Formation', 'Durée et format', 'Prix', 'Sessions', 'Statut', 'Action'].map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>{affichees.map((x) => <LigneFormation key={x.id} {...proprietes(x)} />)}</tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="wrap fl-page">
      {entete}
      <Synthese formations={formations} onCompleter={completer} />
      <div className="fl-filtres">
        <div className="fl-onglets" role="toolbar" aria-label="Filtrer par statut">
          {ONGLETS.map(([k, lab]) => (
            <button type="button" key={k} className={`fl-onglet ${onglet === k ? 'on' : ''}`} aria-pressed={onglet === k} onClick={() => setOnglet(k)}>
              {lab}<span className="fl-onglet-n">{compteurs[k]}</span>
            </button>
          ))}
        </div>
        <label className="fl-recherche"><Icone nom="search" taille={18} /><input type="search" placeholder="Rechercher une formation" aria-label="Rechercher une formation" value={recherche} onChange={(e) => setRecherche(e.target.value)} /></label>
        <select className="fl-theme-choix" aria-label="Filtrer par thème" value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="">Tous les thèmes</option>
          {themesPresents(formations).map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
        </select>
        <div className="fl-vues" role="group" aria-label="Affichage">
          {[['cartes', 'Cartes'], ['liste', 'Liste']].map(([k, lab]) => (
            <button type="button" key={k} className={vue === k ? 'on' : ''} aria-pressed={vue === k} onClick={() => setVue(k)}>{lab}</button>
          ))}
        </div>
      </div>
      {contenu}
      {lienDemo}
      {dialogues}
    </div>
  )
}

export default FormationsListe
