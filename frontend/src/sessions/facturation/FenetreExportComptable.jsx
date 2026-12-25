import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { dateFr } from '../serviceApi'
import { erreurDatesExport, exporterComptable, PERIODES_EXPORT, periodeExport } from './serviceFacturationSession'

const FORMATS = [['xlsx', 'Excel (.xlsx)', 'Un fichier, deux onglets'], ['csv', 'CSV', '2 fichiers dans un .zip, séparateur « ; »']]

// SCRUM-302 : « Exporter pour le comptable » : factures, avoirs et paiements d'une période, en Excel ou en CSV ; depuis
// l'onglet Facturation (`session` : cette session) ou depuis Paramètres › Facturation (toutes les sessions). Les
// raccourcis remplissent les dates ; modifier une date désélectionne le raccourci. « Télécharger » : le fichier est
// enregistré sous le nom donné par le serveur, la fenêtre se ferme et un toast l'annonce.
export function FenetreExportComptable({ session = null, onFermer }) {
  const [raccourci, setRaccourci] = useState('mois')
  const [[du, au], setDates] = useState(() => periodeExport('mois'))
  const [format, setFormat] = useState('xlsx')
  const [erreurAu, setErreurAu] = useState('')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const toast = useToast()

  const choisir = (code) => { setRaccourci(code); setDates(periodeExport(code)); setErreurAu('') }
  const changerDate = (indice) => (e) => {
    setRaccourci(null)
    setErreurAu('')
    setDates((d) => (indice === 0 ? [e.target.value, d[1]] : [d[0], e.target.value]))
  }

  async function telecharger() {
    const controle = erreurDatesExport(du, au)
    if (controle) {
      setErreurAu(controle)
      return
    }
    setEnCours(true)
    setErreur('')
    try {
      const nom = await exporterComptable({ du, au, format, session })
      toast(`Export téléchargé : ${nom}`)
      onFermer()
    } catch (e) {
      if (e.champs?.au) setErreurAu(e.champs.au)
      else setErreur(Object.values(e.champs || {})[0] || e.message)
      setEnCours(false)
    }
  }

  const fermer = () => { if (!enCours) onFermer() }
  return (
    <Modal onFermer={fermer}>
      <dialog open className="dialog fa-fenetre fa-fenetre-export" aria-modal="true" aria-labelledby="fa-export-titre">
        <h2 id="fa-export-titre">Exporter pour le comptable</h2>
        <p className="fa-export-sous-titre">Vos factures, avoirs et paiements, à transmettre à votre comptable.</p>
        <p className="fa-perimetre">
          {session ? <>Cette session : <b>{session.nom} · {dateFr(session.date_debut)} – {dateFr(session.date_fin)}</b></> : <b>Toutes les sessions</b>}
        </p>
        <div className="fa-corps">
          <fieldset className="fa-qui">
            <legend className="fa-libelle">Période</legend>
            <div className="fa-raccourcis" role="group" aria-label="Raccourcis de période">
              {PERIODES_EXPORT.map(([code, libelle]) => (
                <button key={code} type="button" className={`btn btn-line${raccourci === code ? ' on' : ''}`} aria-pressed={raccourci === code}
                        onClick={() => choisir(code)}>{libelle}</button>
              ))}
            </div>
            <div className="fa-colonnes">
              <div className="fa-champ">
                <label htmlFor="fa-export-du">Du</label>
                <input id="fa-export-du" className="inp" type="date" value={du} onChange={changerDate(0)} />
              </div>
              <div className="fa-champ">
                <label htmlFor="fa-export-au">Au</label>
                <input id="fa-export-au" className={`inp${erreurAu ? ' fa-err' : ''}`} type="date" value={au} onChange={changerDate(1)}
                       aria-invalid={erreurAu ? true : undefined} aria-describedby={erreurAu ? 'fa-export-au-err' : undefined} />
                {erreurAu && <span className="fa-avert" id="fa-export-au-err">{erreurAu}</span>}
              </div>
            </div>
          </fieldset>
          <fieldset className="fa-qui">
            <legend className="fa-libelle">Format</legend>
            <div className="fa-qui-choix">
              {FORMATS.map(([valeur, titre, detail]) => (
                <label key={valeur} className={`fa-qui-option${format === valeur ? ' on' : ''}`}>
                  <input type="radio" name="fa-export-format" value={valeur} checked={format === valeur} onChange={() => setFormat(valeur)} />
                  <span><b>{titre}</b><small>{detail}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="fa-contenu-export">
            <p><b>Factures et avoirs :</b> n°, type, date, client, SIREN, session, formation, HT, TVA, TTC, statut, facture liée.</p>
            <p><b>Paiements :</b> date, n° de facture, client, montant, moyen, référence.</p>
            <p>Les brouillons ne sont pas exportés.</p>
          </div>
        </div>
        {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={fermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={enCours} onClick={() => { void telecharger() }}>
            {enCours ? 'Téléchargement…' : 'Télécharger'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
