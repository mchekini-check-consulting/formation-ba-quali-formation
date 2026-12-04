import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import { dateCourte, horaires, pastille } from './reglesEmargement'
import { feuilleSession } from './serviceEmargement'
import './emargement.css'

// RG-E47 : la feuille dans la présentation du PDF (en pleine largeur, comme un écran normal) : en-tête de
// l'organisme, Formation / Date / Horaires / Lieu, les apprenants et le formateur avec leur case de signature
// (vide tant que personne n'a signé). Lot A : consultation seulement (modifications : lot B).
export function FeuilleEmargement({ feuille }) {
  const { texte, classe } = pastille(feuille)
  return (
    <article className="em-feuille" aria-label={`Feuille d’émargement · ${dateCourte(feuille.date)} ${feuille.periode_libelle}`}>
      <div className="em-feuille-tete">
        <div>
          <b>{feuille.organisme.nom}</b>
          {feuille.organisme.nda && <span className="em-aide">Déclaration d’activité n° {feuille.organisme.nda}</span>}
          <span className="em-aide">{feuille.organisme.adresse}</span>
        </div>
        <span className={`pill ${classe}`}>{texte}</span>
      </div>
      <h2 className="em-feuille-titre">FEUILLE D’ÉMARGEMENT</h2>
      <table className="em-infos">
        <tbody>
          <tr><th scope="row">Formation</th><td>{feuille.formation}</td></tr>
          <tr><th scope="row">Date</th><td>{feuille.date_libelle} · {feuille.periode_libelle}</td></tr>
          <tr><th scope="row">Horaires</th><td>{horaires(feuille)}</td></tr>
          <tr><th scope="row">Lieu</th><td>{feuille.lieu}</td></tr>
        </tbody>
      </table>
      <p className="em-sous-titre">Apprenants <span className="em-nombre">{feuille.apprenants.length}</span></p>
      <table className="em-table">
        <thead><tr><th scope="col">Apprenant</th><th scope="col">Signature</th></tr></thead>
        <tbody>
          {feuille.apprenants.map((a) => <tr key={a.nom}><td>{a.nom}</td><td className="em-case" /></tr>)}
        </tbody>
      </table>
      <table className="em-table">
        <thead><tr><th scope="col">Formateur</th><th scope="col">Signature</th></tr></thead>
        <tbody>
          <tr>
            <td>{feuille.formateur || 'Aucun formateur'}</td>
            <td className="em-case">
              {feuille.signature_formateur && <img src={feuille.signature_formateur} alt={`Signature de ${feuille.formateur}`} />}
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  )
}

// Page « Ouvrir » / « Voir la feuille » de l'onglet Émargement
export function PageFeuille() {
  const { id, feuille: feuilleId } = useParams()
  const [feuille, setFeuille] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { feuilleSession(id, feuilleId).then(setFeuille).catch(setErreur) }, [id, feuilleId])
  return (
    <div className="wrap em-page">
      <Link className="fs-retour" to={`/sessions/${id}`} state={{ onglet: 'emargement' }}>‹ Émargement de la session</Link>
      {erreur && <ErreurChargement erreur={erreur} />}
      {!erreur && !feuille && <p className="chargement">Chargement de la feuille…</p>}
      {feuille && <FeuilleEmargement feuille={feuille} />}
    </div>
  )
}
