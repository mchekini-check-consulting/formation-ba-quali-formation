import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Icone from '../../components/Icone'
import { useToast } from '../../components/toastContext'
import { lireConnexionYousign } from '../../parametres/serviceYousign'
import { appliquerSignature } from '../editeur/extensions'
import {
  AVERTISSEMENT_SANS_CODE, basculerSignataire, deplacerSignataire, EXPIRATIONS, MESSAGE_AJOUTEE, MESSAGE_AU_MOINS_UN, MESSAGE_RETIREE,
  RELANCES, resumeSignature, signataire, SIGNATAIRES, VERIFICATIONS,
} from './reglesSignature'

// SCRUM-249 : état de la connexion Yousign (SCRUM-248) en haut de la carte
function EtatYousign() {
  const [connexion, setConnexion] = useState(null)
  useEffect(() => {
    let actif = true
    lireConnexionYousign()
      .then((c) => { if (actif) setConnexion(c) })
      .catch(() => { if (actif) setConnexion({ connecte: false }) })
    return () => { actif = false }
  }, [])
  if (!connexion) return null
  if (connexion.connecte) {
    const environnement = connexion.environnement === 'Production' ? 'production' : 'sandbox (test)'
    return <p className="sig-yousign sig-yousign-ok"><span className="sig-point" aria-hidden="true" />Yousign connecté · {environnement}</p>
  }
  return (
    <p className="sig-yousign"><span className="sig-point" aria-hidden="true" />Yousign n’est pas encore connecté. <Link to="/parametres/signature-electronique">Paramètres</Link></p>
  )
}

// Paramètres d'envoi (RG-S18), visibles une fois les zones ajoutées ; « Sans code » : avertissement (RG-S20)
function ParametresEnvoi({ reglage, onChanger }) {
  return (
    <div className="sig-parametres">
      <label className="sig-champ">Vérification du signataire
        <select value={reglage.verification} onChange={(e) => onChanger({ verification: e.target.value })}>
          {VERIFICATIONS.map((v) => <option key={v.valeur} value={v.valeur}>{v.libelle}</option>)}
        </select>
      </label>
      {reglage.verification === 'aucune' && <p className="sig-avertissement" role="alert">{AVERTISSEMENT_SANS_CODE}</p>}
      <label className="sig-champ">Expire après
        <select value={reglage.expiration_jours} onChange={(e) => onChanger({ expiration_jours: Number(e.target.value) })}>
          {EXPIRATIONS.map((j) => <option key={j} value={j}>{j} jours</option>)}
        </select>
      </label>
      <label className="sig-champ">Relance automatique
        <select value={reglage.relance_jours} onChange={(e) => onChanger({ relance_jours: Number(e.target.value) })}>
          {RELANCES.map((r) => <option key={r.valeur} value={r.valeur}>{r.libelle}</option>)}
        </select>
      </label>
      <p className="sig-aide">Ces réglages sont repris à chaque envoi et restent modifiables au moment d’envoyer.</p>
    </div>
  )
}

// Phrase sous le titre de la carte
function explication(actif, reglage) {
  if (!actif) return 'Ajoutez les zones de signature en bas du document. À l’envoi, chaque personne signe à sa place avec Yousign.'
  if (reglage.signataires.length < 2) return 'Les zones de signature sont en bas du document.'
  return reglage.ordre === 'libre'
    ? 'Les zones de signature sont en bas du document. Les personnes signent dans n’importe quel ordre.'
    : 'Les zones de signature sont en bas du document. Les personnes signent dans l’ordre des numéros.'
}

// RG-S16 : ordre de signature, proposé à partir de 2 personnes
function ChoixOrdre({ ordre, onChoisir }) {
  return (
    <fieldset className="sig-groupe">
      <legend>Ordre de signature</legend>
      <label className="sig-choix">
        <input type="radio" name="sig-ordre" checked={ordre === 'libre'} onChange={() => onChoisir('libre')} />
        <b>Peu importe l’ordre</b>
        <span className="sig-aide">Tout le monde reçoit le lien en même temps et signe quand il veut.</span>
      </label>
      <label className="sig-choix">
        <input type="radio" name="sig-ordre" checked={ordre === 'ordonne'} onChange={() => onChoisir('ordonne')} />
        <b>Dans l’ordre des numéros</b>
        <span className="sig-aide">La personne suivante reçoit le lien quand la précédente a signé.</span>
      </label>
    </fieldset>
  )
}

// SCRUM-249 (compléments) : « Qui signe en premier ? » (ordre des numéros) : chaque personne se déplace en la
// glissant par sa poignée ou avec les flèches ↑ ↓ ; les numéros des zones du document suivent cet ordre
// SCRUM-262 : repris dans la fenêtre « Envoyer pour signature » (ordre de cet envoi), avec son propre identifiant
export function OrdreSignataires({ signataires, onDeplacer, idTitre = 'sig-premier' }) {
  const glisse = useRef(null)
  return (
    <div className="sig-groupe">
      <p className="sig-sous-titre" id={idTitre}>Qui signe en premier ?</p>
      <ol className="sig-ordre" aria-labelledby={idTitre}>
        {signataires.map((code, i) => {
          const nom = signataire(code).carte
          return (
            <li key={code} className="sig-ordre-ligne" draggable title="Glisser pour changer l’ordre"
              onDragStart={(e) => { glisse.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', code) }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); if (glisse.current !== null) onDeplacer(glisse.current, i); glisse.current = null }}
              onDragEnd={() => { glisse.current = null }}>
              <span className="sig-poignee" aria-hidden="true">⠿</span>
              <span className="sig-numero">{i + 1}</span>
              <span className="sig-ordre-nom">{nom}</span>
              <button type="button" className="sig-fleche-ordre" aria-label={`Monter ${nom}`} disabled={i === 0}
                onClick={() => onDeplacer(i, i - 1)}>↑</button>
              <button type="button" className="sig-fleche-ordre" aria-label={`Descendre ${nom}`} disabled={i === signataires.length - 1}
                onClick={() => onDeplacer(i, i + 1)}>↓</button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// Carte « Signature électronique » (maquette : prototype-bibliotheque, éditeur de la convention), au-dessus de
// « Variables », seulement sur les documents à signer. `signature` : { reglage, actif } (actif = zones dans le
// document) ; `onChange` reçoit le nouvel état. Les zones suivent tout de suite les cases et l'ordre.
// SCRUM-249 (évolution) : carte repliable : le titre (avec sa flèche) ouvre ou ferme le contenu ; fermée par défaut si le
// document n'a pas de signature, ouverte s'il en a une ; fermée, un résumé s'affiche à côté du titre
// SCRUM-262 : `ouvrir` change -> la carte s'ouvre et s'affiche (« Ajouter la signature » de la fenêtre d'envoi)
export function CarteSignature({ editor, signature, onChange, ouvrir = 0 }) {
  const toast = useToast()
  const { reglage, actif } = signature
  const [ouverte, setOuverte] = useState(actif)
  const [ouvertureVue, setOuvertureVue] = useState(ouvrir)
  if (ouvrir !== ouvertureVue) { // nouvelle demande d'ouverture : ajustée pendant l'affichage (pas d'effet)
    setOuvertureVue(ouvrir)
    setOuverte(true)
  }
  const carte = useRef(null)
  useEffect(() => {
    if (ouvrir) carte.current?.scrollIntoView?.({ block: 'start' })
  }, [ouvrir])

  function changer(modifs) {
    const suivant = { ...reglage, ...modifs }
    if (actif && (modifs.signataires || modifs.ordre)) appliquerSignature(editor, suivant)
    onChange({ reglage: suivant, actif })
  }
  function basculer(code, coche) {
    const signataires = basculerSignataire(reglage.signataires, code, coche)
    if (signataires) changer({ signataires })
    else toast(MESSAGE_AU_MOINS_UN) // la case reste cochée
  }
  function ajouter() {
    appliquerSignature(editor, reglage)
    onChange({ reglage, actif: true })
    toast(MESSAGE_AJOUTEE)
  }
  function retirer() {
    appliquerSignature(editor, null)
    onChange({ reglage, actif: false })
    toast(MESSAGE_RETIREE)
  }

  return (
    <section className="sig-carte" aria-labelledby="sig-titre" ref={carte}>
      <h2 className="sig-entete">
        <button type="button" className="sig-bascule" aria-expanded={ouverte} aria-controls="sig-contenu"
          onClick={() => setOuverte((o) => !o)}>
          <span id="sig-titre">Signature électronique</span>
          {!ouverte && <span className="sig-resume">{resumeSignature(signature)}</span>}
          <span className={`sig-fleche${ouverte ? ' ouverte' : ''}`} aria-hidden="true"><Icone nom="chev" taille={18} /></span>
        </button>
      </h2>
      <div id="sig-contenu" className="sig-contenu" hidden={!ouverte}>
        <EtatYousign />
        <p className="sig-aide">{explication(actif, reglage)}</p>
        <fieldset className="sig-groupe">
          <legend>Qui signe ?</legend>
          {SIGNATAIRES.map((s) => (
            <label key={s.code} className="sig-choix">
              <input type="checkbox" checked={reglage.signataires.includes(s.code)} onChange={(e) => basculer(s.code, e.target.checked)} />
              <b>{s.carte}{s.precision && <span className="sig-aide sig-precision"> ({s.precision})</span>}</b>
            </label>
          ))}
        </fieldset>
        {reglage.signataires.length > 1 && <ChoixOrdre ordre={reglage.ordre} onChoisir={(ordre) => changer({ ordre })} />}
        {reglage.signataires.length > 1 && reglage.ordre === 'ordonne' && (
          <OrdreSignataires signataires={reglage.signataires}
            onDeplacer={(depuis, vers) => changer({ signataires: deplacerSignataire(reglage.signataires, depuis, vers) })} />
        )}
        {actif
          ? (
            <>
              <ParametresEnvoi reglage={reglage} onChanger={changer} />
              <button type="button" className="btn btn-line" onClick={retirer}>Retirer la signature</button>
            </>
          )
          : <button type="button" className="btn btn-primary" onClick={ajouter}>Ajouter la signature en bas du document</button>}
      </div>
    </section>
  )
}
