import { useState } from 'react'
import { Modal } from '../components/Modal'
import { erreursHoraires, LIEUX } from './reglesHoraires'

// SCRUM-267 (RG-E50) : « Modifier horaires et lieu » d'une demi-journée à venir ou à lancer, pour elle seule : heures
// de début et de fin, lieu (en salle, à distance, ou les deux), salle et adresse et/ou lien de la classe virtuelle,
// e-mail aux apprenants et au formateur (case cochée par défaut). Mêmes contrôles que le serveur, qui décide.

function Champ({ id, libelle, erreur, children }) {
  return (
    <div className="field">
      <label htmlFor={id}>{libelle}</label>
      {children}
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
    </div>
  )
}

export function FenetreHoraires({ feuille, onEnregistrer, onFermer }) {
  const actuel = feuille.horaires_lieu
  const [valeurs, setValeurs] = useState({
    heure_debut: actuel.heure_debut_saisie, heure_fin: actuel.heure_fin_saisie, modalite: actuel.modalite,
    salle: actuel.salle, lien_classe_virtuelle: actuel.lien_classe_virtuelle, prevenir: true,
  })
  const [erreurs, setErreurs] = useState({})
  const [refus, setRefus] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const changer = (champ) => (e) => {
    const valeur = e.target.type === 'checkbox' ? e.target.checked : e.target.value
    setValeurs((v) => ({ ...v, [champ]: valeur }))
    setErreurs({})
    setRefus(null)
  }
  const enSalle = valeurs.modalite !== 'DISTANCIEL'
  const aDistance = valeurs.modalite !== 'PRESENTIEL'

  function enregistrer(e) {
    e.preventDefault()
    const trouvees = erreursHoraires(valeurs)
    setErreurs(trouvees)
    if (Object.keys(trouvees).length) return
    setEnvoi(true)
    onEnregistrer({ ...valeurs, salle: enSalle ? valeurs.salle.trim() : '',
      lien_classe_virtuelle: aDistance ? valeurs.lien_classe_virtuelle.trim() : '' })
      .then(onFermer)
      .catch((erreur) => { setRefus(erreur.message); setEnvoi(false) })
  }

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre em-horaires" aria-modal="true" aria-labelledby="em-horaires-titre">
        <form onSubmit={enregistrer} noValidate>
          <div className="mod-dup-corps">
            <h2 id="em-horaires-titre">Modifier horaires et lieu</h2>
            <p>{feuille.date_libelle} · {feuille.periode_libelle} · pour cette demi-journée seulement.</p>
            <div className="em-horaires-heures">
              <Champ id="em-h-debut" libelle="Début" erreur={erreurs.heure_debut}>
                <input id="em-h-debut" type="time" value={valeurs.heure_debut} onChange={changer('heure_debut')} />
              </Champ>
              <Champ id="em-h-fin" libelle="Fin" erreur={erreurs.heure_fin}>
                <input id="em-h-fin" type="time" value={valeurs.heure_fin} onChange={changer('heure_fin')} />
              </Champ>
            </div>
            <fieldset className="field em-horaires-lieu">
              <legend>Lieu</legend>
              {LIEUX.map((l) => (
                <label key={l.valeur}>
                  <input type="radio" name="em-h-lieu" value={l.valeur} checked={valeurs.modalite === l.valeur}
                    onChange={changer('modalite')} /> {l.libelle}
                </label>
              ))}
            </fieldset>
            {enSalle && (
              <Champ id="em-h-salle" libelle="Salle et adresse" erreur={erreurs.salle}>
                <input id="em-h-salle" value={valeurs.salle} maxLength={255} placeholder="Ex. Salle B, 12 rue de la Paix, Lyon"
                  onChange={changer('salle')} />
              </Champ>
            )}
            {aDistance && (
              <Champ id="em-h-lien" libelle="Lien de la classe virtuelle" erreur={erreurs.lien}>
                <input id="em-h-lien" type="url" value={valeurs.lien_classe_virtuelle} maxLength={500}
                  placeholder="https://" onChange={changer('lien_classe_virtuelle')} />
              </Champ>
            )}
            <label className="em-horaires-prevenir">
              <input type="checkbox" checked={valeurs.prevenir} onChange={changer('prevenir')} />
              {' '}Prévenir les apprenants et le formateur par e-mail
            </label>
            {refus && <p className="mod-erreur" role="alert">{refus}</p>}
          </div>
          <footer className="mod-fenetre-pied">
            <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={envoi}>Enregistrer</button>
          </footer>
        </form>
      </dialog>
    </Modal>
  )
}
