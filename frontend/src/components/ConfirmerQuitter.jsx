import { Modal } from './Modal'

// SCRUM-244 (maquette SCRUM-244-1, RG8, RG47) : « Quitter sans enregistrer ? », commune aux documents et, plus tard,
// aux questionnaires et quiz. `texte` : ce qui sera perdu ; « Continuer » reste sur la page, « Quitter sans
// enregistrer » quitte sans rien changer. Un clic sur le fond ou Échap valent « Continuer ».
export function ConfirmerQuitter({ texte, onContinuer, onQuitter }) {
  return (
    <Modal onFermer={onContinuer}>
      <dialog open className="dialog dlg-quitter" aria-modal="true" aria-labelledby="dlg-quitter-titre">
        <h2 id="dlg-quitter-titre">Quitter sans enregistrer ?</h2>
        <p>{texte}</p>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onContinuer} autoFocus>Continuer</button>
          <button type="button" className="btn btn-danger" onClick={onQuitter}>Quitter sans enregistrer</button>
        </div>
      </dialog>
    </Modal>
  )
}
