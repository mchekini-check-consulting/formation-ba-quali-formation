import { idLigneEnvoi, libelleElements } from './regleEnvoi'

// Bandeaux discrets (XE6) : envois qui attendent leur document (SCRUM-202, « Voir l'envoi » fait défiler jusqu'à sa ligne)
// (onglet Questionnaires : « 1 envoi attend son questionnaire ») et documents à envoyer soi-même à une personne ajoutée
// en cours de route (SCRUM-199) ; chaque lien ouvre l'envoi
export function BandeauxDiscrets({ bandeau, rappels = [], onOuvrir }) {
  if (!bandeau && rappels.length === 0) return null
  const voir = () => document.getElementById(idLigneEnvoi(bandeau.premier))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  return (
    <div className="od-bandeaux">
      {bandeau && (
        <output className="od-ligne-bandeau">
          <span className="od-point" aria-hidden="true" /><b>{bandeau.titre}</b><span>{bandeau.texte}</span>
          <button type="button" className="od-lien" onClick={voir}>Voir l’envoi</button>
        </output>
      )}
      {rappels.map((g) => (
        <p key={g.cle} className="od-ligne-bandeau">
          <span className="od-point" aria-hidden="true" /><b>À envoyer vous-même</b>
          <span>
            · {g.nom} n’a pas reçu{' '}
            {g.lignes.map((l, i) => (
              <span key={l.destinataire}>
                {i > 0 && ', '}
                <button type="button" className="od-lien od-lien-texte" onClick={() => onOuvrir(l.envoi)}>{libelleElements(l.envoi.elements)}</button>
              </span>
            ))}
          </span>
        </p>
      ))}
    </div>
  )
}
