import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { EtapeInformations } from '../pages/NouvelleSession'
import { refusModification, verifierModification } from './regleModification'
import { listerFormations, modifierSession, valeursSession } from './serviceApi'

// SCRUM-36 (pas de maquette : style des panneaux des SCRUM-179 et 180) : panneau latéral « Modifier la session » de la
// fiche. Formulaire de l'étape 1 de la création (SCRUM-166, EtapeInformations), pré-rempli avec les valeurs actuelles,
// mêmes règles et messages ; en plus, pas moins de places que d'inscrits. Pas de formateurs ni d'apprenants : ils se
// gèrent dans leurs onglets. « Annuler » ferme sans rien enregistrer ; « Enregistrer » renvoie la fiche à jour (onEnregistre).
export function PanneauModifierSession({ session, onFermer, onEnregistre }) {
  const [formations, setFormations] = useState(null)
  const [s, setS] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)

  useEffect(() => {
    Promise.all([listerFormations(), valeursSession(session.id)])
      .then(([f, valeurs]) => { setFormations(f); setS(valeurs) })
      .catch(setErreurChargement)
  }, [session.id])

  // Mêmes comportements que la création : l'erreur d'un champ modifié disparaît
  const changer = (modif) => {
    setS({ ...s, ...modif })
    setErreurs(Object.fromEntries(Object.entries(erreurs).filter(([k]) => !(k in modif))))
  }
  const saisie = (k) => ({
    id: `ns-${k}`, value: s[k], autoComplete: 'off', onChange: (e) => changer({ [k]: e.target.value }),
    className: `inp${erreurs[k] ? ' err' : ''}`, 'aria-invalid': erreurs[k] ? true : undefined,
    'aria-describedby': erreurs[k] ? `ns-${k}-err` : undefined,
  })

  const enregistrer = async () => {
    const e = verifierModification(s, session.nombre_apprenants)
    setErreurs(e)
    setErreur(null)
    if (Object.keys(e).length || envoi) return
    setEnvoi(true)
    try {
      onEnregistre(await modifierSession(session.id, s))
    } catch (err) {
      const refus = refusModification(err)
      setEnvoi(false)
      if (refus.champs) setErreurs(refus.champs)
      else setErreur(refus.message)
    }
  }

  let corps
  if (!s) corps = erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement de la session…</p>
  else corps = <EtapeInformations s={s} erreurs={erreurs} saisie={saisie} formations={formations} changer={changer} />
  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa oa-panneau ms-panneau" aria-modal="true" aria-labelledby="ms-titre">
        <div className="pa-tete">
          <div>
            <h2 id="ms-titre">Modifier la session</h2>
            <p className="sub">Les champs marqués d’un astérisque sont obligatoires.</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="pa-corps">
          {corps}
          {erreur && <p className="errtxt ns-erreur" role="alert">{erreur}</p>}
        </div>
        <div className="pa-pied">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={!s || envoi}>Enregistrer</button>
        </div>
      </dialog>
    </Modal>
  )
}
