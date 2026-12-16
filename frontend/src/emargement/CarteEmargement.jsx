import { useEffect, useState } from 'react'
import { useToast } from '../components/toastContext'
import { enregistrerParametres, lireParametres } from './serviceEmargement'
import './emargement.css'

// RG-E34 : valeurs proposées et aides (maquette prototype-sessions, menu Paramètres, ep-sec)
const RETARDS = [5, 10, 15, 30]
const RAPPELS = [{ valeur: 0, libelle: 'Pas de rappel' }, ...[5, 10, 15].map((m) => ({ valeur: m, libelle: `${m} minutes après le début` }))]
const ALERTES = [1, 2, 3]
// « 9h00 » (serveur) -> « 09:00 » (champ horaire)
const enMinutes = (h) => {
  const [heures, minutes] = (h || '').split('h')
  return heures ? `${heures.padStart(2, '0')}:${minutes}` : ''
}
// Réglages d'origine (« Rétablir les réglages d'origine ») ; « Prévenir l'apprenant de son absence » (SCRUM-272) n'est
// ni affiché ni envoyé
const REGLAGES_ORIGINE = {
  retard_minutes: 15, rappel_minutes: 10, alerte_absences: 2, prevenir_entreprise: false,
  matin_debut: '09:00', matin_fin: '12:30', apres_midi_debut: '13:30', apres_midi_fin: '17:00',
}
const CHAMPS = Object.keys(REGLAGES_ORIGINE)
const HORAIRES = ['matin_debut', 'matin_fin', 'apres_midi_debut', 'apres_midi_fin']
const MESSAGE_ENREGISTRE = 'Réglages d’émargement enregistrés.'

// Les réglages du serveur dans la forme des champs de l'écran
const enFormulaire = (p) => Object.fromEntries(CHAMPS.map((c) => [c, HORAIRES.includes(c) ? enMinutes(p[c]) : p[c]]))

function Choix({ id, libelle, aide, valeur, options, onChanger }) {
  return (
    <div className="par-champ">
      <label htmlFor={id}>{libelle}</label>
      <select id={id} className="par-select" value={valeur} aria-describedby={`${id}-aide`}
        onChange={(e) => onChanger(Number(e.target.value))}>
        {options.map((o) => <option key={o.valeur} value={o.valeur}>{o.libelle}</option>)}
      </select>
      <span className="par-hint" id={`${id}-aide`}>{aide}</span>
    </div>
  )
}

function Horaires({ titre, prefixe, valeurs, onChanger }) {
  return (
    <fieldset className="par-horaires">
      <legend>{titre}</legend>
      <div className="par-horaires-champs">
        <input type="time" className="par-heure" aria-label={`${titre} : début`} value={valeurs[`${prefixe}_debut`]}
          onChange={(e) => onChanger({ [`${prefixe}_debut`]: e.target.value })} />
        <span aria-hidden="true">→</span>
        <input type="time" className="par-heure" aria-label={`${titre} : fin`} value={valeurs[`${prefixe}_fin`]}
          onChange={(e) => onChanger({ [`${prefixe}_fin`]: e.target.value })} />
      </div>
    </fieldset>
  )
}

// SCRUM-263 : Paramètres › Émargement, pour toutes les sessions (même cadre que la carte « E-mails »). Les changements
// restent dans l'écran jusqu'à « Enregistrer » (tous les réglages en une fois) ; « Rétablir les réglages d'origine »
// ne fait que remettre les valeurs d'origine dans l'écran. Le serveur refuse une fin pas après le début.
export function CarteEmargement() {
  const toast = useToast()
  const [valeurs, setValeurs] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [enCours, setEnCours] = useState(false)
  // Une lecture abandonnée (page quittée, double montage en développement) n'écrase pas ce qui est saisi
  useEffect(() => {
    let actif = true
    lireParametres()
      .then((p) => { if (actif) setValeurs(enFormulaire(p)) })
      .catch((e) => { if (actif) setErreur(e.message) })
    return () => { actif = false }
  }, [])

  const changer = (modifs) => setValeurs((v) => ({ ...v, ...modifs }))

  async function enregistrer() {
    setErreur(null)
    setEnCours(true)
    try {
      setValeurs(enFormulaire(await enregistrerParametres(valeurs)))
      toast(MESSAGE_ENREGISTRE)
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnCours(false)
    }
  }
  return (
    <section className="card par-carte" aria-labelledby="em-parametres-titre">
      <div className="par-carte-tete">
        <h2 id="em-parametres-titre">Émargement</h2>
        <p className="par-hint">Ces réglages valent pour toutes les sessions. La clôture automatique (30 minutes après la fin) et le QR code (5 secondes) ne se règlent pas.</p>
      </div>
      {valeurs && (
        <>
          <div className="par-sec">
            <h3>Présence</h3>
            <div className="par-grille">
              <Choix id="em-retard" libelle="Retard à partir de" valeur={valeurs.retard_minutes}
                aide="Après ce délai, l’apprenant qui signe est noté « Retard »."
                options={RETARDS.map((m) => ({ valeur: m, libelle: `${m} minutes` }))} onChanger={(v) => changer({ retard_minutes: v })} />
              <Choix id="em-rappel" libelle="Rappel automatique" valeur={valeurs.rappel_minutes}
                aide="E-mail aux apprenants qui n’ont pas encore signé."
                options={RAPPELS} onChanger={(v) => changer({ rappel_minutes: v })} />
              <Choix id="em-alerte" libelle="Alerte d’absences répétées" valeur={valeurs.alerte_absences}
                aide="Vous êtes alerté quand un apprenant atteint ce nombre d’absences."
                options={ALERTES.map((n) => ({ valeur: n, libelle: `${n} demi-journée${n > 1 ? 's' : ''}` }))}
                onChanger={(v) => changer({ alerte_absences: v })} />
            </div>
          </div>
          <div className="par-sec">
            <h3>Horaires par défaut</h3>
            <p className="par-hint">Utilisés pour les feuilles quand le planning ne donne pas d’horaires.</p>
            <div className="par-grille par-grille-2">
              <Horaires titre="Matin" prefixe="matin" valeurs={valeurs} onChanger={changer} />
              <Horaires titre="Après-midi" prefixe="apres_midi" valeurs={valeurs} onChanger={changer} />
            </div>
          </div>
          <div className="par-sec">
            <h3>Entreprises clientes</h3>
            <label className="par-interrupteur">
              <input type="checkbox" role="switch" checked={valeurs.prevenir_entreprise} aria-describedby="em-entreprise-aide"
                onChange={(e) => changer({ prevenir_entreprise: e.target.checked })} />
              <span className="par-switch" aria-hidden="true" />
              {/* Texte du libellé directement dans son bloc (pas dans un <b>) : SonarQube le trouve ; gras par le style */}
              <span>
                Prévenir l’entreprise des absences de ses salariés
                <span className="par-hint" id="em-entreprise-aide">À la fin de chaque demi-journée, l’interlocuteur de l’entreprise reçoit la liste de ses salariés absents.</span>
              </span>
            </label>
          </div>
        </>
      )}
      {erreur && <p className="par-erreur" role="alert">{erreur}</p>}
      {valeurs && (
        <div className="par-actions">
          <button type="button" className="btn btn-line" onClick={() => { setErreur(null); setValeurs({ ...REGLAGES_ORIGINE }) }}>
            Rétablir les réglages d’origine
          </button>
          <button type="button" className="btn btn-primary" onClick={() => { void enregistrer() }} disabled={enCours}>Enregistrer</button>
        </div>
      )}
    </section>
  )
}
