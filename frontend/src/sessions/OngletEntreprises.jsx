import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import PanneauEntreprise from '../entreprises/PanneauEntreprise'
import { initialesEntreprise, salariesInscrits, texteInterlocuteur } from './regleFiche'
import { entreprisesSession, initiales } from './serviceApi'

// SCRUM-181 (maquettes SCRUM-181_01 et 02), présentation de la maquette Q2 : onglet Entreprises de la fiche session, en
// lecture seule, posé sur le fond blanc. Entreprises clientes dont au moins un salarié est inscrit
// (GET /sessions/<id>/entreprises/), sans titre ni phrase d'aide (demande BA du 14/12/2026) : initiales, raison sociale, interlocuteur, puis « N salariés inscrits » et une pastille
// par salarié. Q2 (décision produit) : plus de création d'entreprise depuis l'onglet (elle reste dans Parties prenantes).
// Le bouton « + Nouvelle entreprise cliente » et sa fenêtre (SCRUM-113) sont gardés pour resservir ailleurs :
// `ajoutPossible` réaffiche le bouton (faux dans la fiche). La liste est relue à chaque ouverture de l'onglet.
export function OngletEntreprises({ session, lectureSeule = false, ajoutPossible = false }) {
  const [entreprises, setEntreprises] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [creation, setCreation] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    entreprisesSession(session.id).then((r) => setEntreprises(r.entreprises)).catch(setErreurChargement)
  }, [session.id])

  if (!entreprises) {
    return (
      <div className="card fs-vide">
        {erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des entreprises…</p>}
      </div>
    )
  }
  return (
    <section className="ap-onglet" aria-label={`Entreprises clientes · ${entreprises.length}`}>
      {ajoutPossible && !lectureSeule && (
        <div className="ap-tete">
          <button type="button" className="btn btn-line oe-inscrire" onClick={() => { setMessage(null); setCreation(true) }}>
            + Nouvelle entreprise cliente
          </button>
        </div>
      )}
      {message && (
        <div className="sp-bandeau oe-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{message}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setMessage(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      {entreprises.length === 0
        ? (
          <div className="oe-vide">
            <span className="oe-vide-ic" aria-hidden="true"><Icone nom="batiment" taille={28} /></span>
            <p className="oe-vide-titre">Aucune entreprise</p>
            <p>Tous les apprenants sont inscrits à titre individuel.</p>
          </div>
        )
        : (
          <ul className="oe-liste" aria-label="Entreprises clientes de la session">
            {entreprises.map((e) => (
              <li className="oe-ligne" key={e.id}>
                <div className="oe-qui">
                  <span className={`ap-initiales oe-initiales ap-deg${e.id % 6}`} aria-hidden="true">{initialesEntreprise(e.raison_sociale)}</span>
                  <span className="oe-textes">
                    <b className="oe-nom">{e.raison_sociale}</b>
                    <span className="oe-interlocuteur">
                      <Icone nom="personne" taille={13} /><span className="ap-cache">Interlocuteur : </span>
                      {texteInterlocuteur(e.interlocuteur) || '—'}
                    </span>
                  </span>
                </div>
                <div className="oe-salaries">
                  <span className="oe-nombre"><Icone nom="apprenants" taille={14} />{salariesInscrits(e.apprenants.length)}</span>
                  <ul className="oe-pastilles" aria-label={`Salariés de ${e.raison_sociale} inscrits`}>
                    {e.apprenants.map((a) => (
                      <li className="oe-salarie" key={a.id}>
                        <span className={`ap-initiales oe-mini ap-deg${a.id % 6}`} aria-hidden="true">{initiales(a)}</span>
                        {a.prenom} {a.nom}
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        )}
      {creation && (
        <PanneauEntreprise onFermer={() => setCreation(false)} onCree={(e) => {
          setCreation(false)
          setMessage(`L’entreprise cliente « ${e.raison_sociale} » a été créée. Elle apparaîtra ici dès qu’un de ses salariés sera inscrit.`)
        }} />
      )}
    </section>
  )
}
