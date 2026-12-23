import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { useToast } from '../components/toastContext'
import { modifierTitreFormateur } from '../sessions/serviceApi'
import { DANS_LES_DOCUMENTS, PH_TITRE, TITRE_MAX, verifierTitre } from './formateurs'
import { Champ } from './PanneauFormateur'
import '../apprenants/apprenants.css'
import './formateurs.css'

// SCRUM-298 (RG4) : fenêtre « Titre ou qualité du formateur » (sous-titre : prénom et nom), ce seul champ, pour compléter
// un formateur existant. « Annuler », la croix, Échap ou un clic à côté la ferment sans rien enregistrer.
// onEnregistre(formateur) : le formateur mis à jour, après l'enregistrement.
export default function FenetreTitreFormateur({ formateur, onFermer, onEnregistre }) {
  const [titre, setTitre] = useState(formateur.specialites || '')
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)

  async function enregistrer() {
    const manque = verifierTitre(titre)
    if (manque) { setErreur(manque); return }
    setEnvoi(true)
    setErreur(null)
    try {
      onEnregistre(await modifierTitreFormateur(formateur.id, titre))
    } catch (e) {
      setErreur([].concat(e.champs?.specialites || e.message)[0])
      setEnvoi(false)
    }
  }

  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa app-panneau app-panneau-simple" aria-modal="true" aria-labelledby="ftf-titre">
        <div className="app-tete">
          <div><h2 id="ftf-titre">Titre ou qualité du formateur</h2><p>{formateur.prenom} {formateur.nom}</p></div>
          <button type="button" className="app-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="app-corps">
          <Champ id="ftf-specialites" label="Titre ou qualité" obligatoire erreur={erreur}
                 aide={`${DANS_LES_DOCUMENTS} Les documents déjà envoyés ne changent pas.`}>
            <textarea id="ftf-specialites" rows={2} maxLength={TITRE_MAX} placeholder={PH_TITRE} value={titre} autoFocus
                      className={`app-inp${erreur ? ' app-inp-err' : ''}`} aria-invalid={erreur ? true : undefined}
                      aria-describedby={erreur ? 'ftf-specialites-err' : 'ftf-specialites-aide'}
                      onChange={(e) => { setTitre(e.target.value); setErreur(null) }} />
          </Champ>
        </div>
        <div className="app-pied">
          <button type="button" className="app-btn app-btn-secondaire" onClick={onFermer}>Annuler</button>
          <button type="button" className="app-btn app-btn-principal" onClick={enregistrer} disabled={envoi}>Enregistrer</button>
        </div>
      </dialog>
    </Modal>
  )
}

// RG3, RG6 : pastille orange d'un formateur sans titre
export const PastilleTitre = () => (
  <span className="app-pastille frm-pastille-titre"><Icone nom="alert" taille={13} epaisseur={2.4} />Titre à compléter</span>
)

// RG3 à RG5, RG7 : pastille et lien « Compléter », qui ouvre la fenêtre ; après l'enregistrement, message « Titre
// enregistré » et onComplete(formateur mis à jour) pour mettre la ligne à jour
export function TitreACompleter({ formateur, onComplete }) {
  const [ouverte, setOuverte] = useState(false)
  const toast = useToast()
  return (
    <span className="frm-a-completer">
      <PastilleTitre />
      <button type="button" className="frm-completer" aria-label={`Compléter le titre de ${formateur.prenom} ${formateur.nom}`}
              onClick={() => setOuverte(true)}>Compléter</button>
      {ouverte && (
        <FenetreTitreFormateur formateur={formateur} onFermer={() => setOuverte(false)}
                               onEnregistre={(f) => { setOuverte(false); toast('Titre enregistré'); onComplete(f) }} />
      )}
    </span>
  )
}
