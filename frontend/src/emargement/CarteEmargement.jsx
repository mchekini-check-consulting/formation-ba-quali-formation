import { useEffect, useState } from 'react'
import { useToast } from '../components/toastContext'
import { enregistrerParametres, lireParametres } from './serviceEmargement'
import './emargement.css'

// RG-E34 : valeurs proposées (maquette : emParamCard)
const RETARDS = [5, 10, 15, 30]
const RAPPELS = [{ valeur: 0, libelle: 'Pas de rappel' }, ...[5, 10, 15].map((m) => ({ valeur: m, libelle: `${m} minutes après le début` }))]
const ALERTES = [1, 2, 3]
// « 9h00 » (serveur) -> « 09:00 » (champ horaire)
const enMinutes = (h) => {
  const [heures, minutes] = (h || '').split('h')
  return heures ? `${heures.padStart(2, '0')}:${minutes}` : ''
}
const MESSAGE_ENREGISTRE = 'Paramètre d’émargement enregistré.'

function Choix({ id, libelle, valeur, options, onChanger }) {
  return (
    <div className="field">
      <label htmlFor={id}>{libelle}</label>
      <select id={id} value={valeur} onChange={(e) => onChanger(Number(e.target.value))}>
        {options.map((o) => <option key={o.valeur} value={o.valeur}>{o.libelle}</option>)}
      </select>
    </div>
  )
}

function Horaires({ titre, prefixe, parametres, onChanger }) {
  return (
    <fieldset className="em-horaires">
      <legend>{titre}</legend>
      <label>De <input type="time" value={enMinutes(parametres[`${prefixe}_debut`])}
        onChange={(e) => onChanger({ [`${prefixe}_debut`]: e.target.value })} /></label>
      <label>à <input type="time" value={enMinutes(parametres[`${prefixe}_fin`])}
        onChange={(e) => onChanger({ [`${prefixe}_fin`]: e.target.value })} /></label>
    </fieldset>
  )
}

// SCRUM-263 : Paramètres › Émargement, pour toutes les sessions ; chaque changement est enregistré aussitôt.
// « Prévenir l'apprenant de son absence » attend la décision du métier (SCRUM-260) : pas affiché.
export function CarteEmargement() {
  const toast = useToast()
  const [parametres, setParametres] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { lireParametres().then(setParametres).catch((e) => setErreur(e.message)) }, [])

  async function changer(modifs) {
    setErreur(null)
    try {
      setParametres(await enregistrerParametres(modifs))
      toast(MESSAGE_ENREGISTRE)
    } catch (e) {
      setErreur(e.message)
    }
  }
  return (
    <section className="card em-parametres" aria-labelledby="em-parametres-titre">
      <h2 id="em-parametres-titre">Émargement</h2>
      <p className="em-aide">Pour toutes les sessions. La clôture automatique (30 minutes après la fin) et le QR code (5 secondes) ne se règlent pas.</p>
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      {parametres && (
        <div className="em-parametres-champs">
          <Choix id="em-retard" libelle="Retard à partir de" valeur={parametres.retard_minutes}
            options={RETARDS.map((m) => ({ valeur: m, libelle: `${m} minutes` }))} onChanger={(v) => changer({ retard_minutes: v })} />
          <Choix id="em-rappel" libelle="Rappel automatique aux apprenants qui n’ont pas signé" valeur={parametres.rappel_minutes}
            options={RAPPELS} onChanger={(v) => changer({ rappel_minutes: v })} />
          <Choix id="em-alerte" libelle="Alerte d’absences répétées (non justifiées)" valeur={parametres.alerte_absences}
            options={ALERTES.map((n) => ({ valeur: n, libelle: `${n} demi-journée${n > 1 ? 's' : ''}` }))}
            onChanger={(v) => changer({ alerte_absences: v })} />
          <label className="em-case-a-cocher">
            <input type="checkbox" checked={parametres.prevenir_entreprise}
              onChange={(e) => changer({ prevenir_entreprise: e.target.checked })} />
            Prévenir l’entreprise cliente des absences de ses salariés
          </label>
          <Horaires titre="Horaires du matin" prefixe="matin" parametres={parametres} onChanger={changer} />
          <Horaires titre="Horaires de l’après-midi" prefixe="apres_midi" parametres={parametres} onChanger={changer} />
        </div>
      )}
    </section>
  )
}
