import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useToast } from '../../components/toastContext'
import { lireConnexionYousign } from '../../parametres/serviceYousign'
import { appliquerSignature } from '../editeur/extensions'
import {
  AVERTISSEMENT_SANS_CODE, basculerSignataire, EXPIRATIONS, MESSAGE_AJOUTEE, MESSAGE_AU_MOINS_UN, MESSAGE_RETIREE,
  RELANCES, SIGNATAIRES, VERIFICATIONS,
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
    <p className="sig-yousign"><span className="sig-point" aria-hidden="true" />Yousign n’est pas encore connecté. <Link to="/parametres">Paramètres</Link></p>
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

// Carte « Signature électronique » (maquette : prototype-bibliotheque, éditeur de la convention), au-dessus de
// « Variables », seulement sur les documents à signer. `signature` : { reglage, actif } (actif = zones dans le
// document) ; `onChange` reçoit le nouvel état. Les zones suivent tout de suite les cases et l'ordre.
export function CarteSignature({ editor, signature, onChange }) {
  const toast = useToast()
  const { reglage, actif } = signature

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
    <section className="sig-carte" aria-labelledby="sig-titre">
      <h2 id="sig-titre">Signature électronique</h2>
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
      {actif
        ? (
          <>
            <ParametresEnvoi reglage={reglage} onChanger={changer} />
            <button type="button" className="btn btn-line" onClick={retirer}>Retirer la signature</button>
          </>
        )
        : <button type="button" className="btn btn-primary" onClick={ajouter}>Ajouter la signature en bas du document</button>}
    </section>
  )
}
