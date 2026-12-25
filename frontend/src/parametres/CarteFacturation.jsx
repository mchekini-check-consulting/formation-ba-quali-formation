import { useEffect, useState } from 'react'
import { useToast } from '../components/toastContext'
import { FenetreExportComptable } from '../sessions/facturation/FenetreExportComptable'
import { enregistrerFacturation, erreursFacturation, lireFacturation, MESSAGE_ENREGISTRE } from './serviceFacturation'

const FORMES = [['', '—'], ['SARL', 'SARL'], ['SAS', 'SAS'], ['SASU', 'SASU'], ['EURL', 'EURL'], ['EI', 'EI'],
  ['ASSOCIATION', 'Association'], ['AUTRE', 'Autre']]
const DELAIS = [['30', '30 jours'], ['45', '45 jours'], ['RECEPTION', 'À réception']]
const AFFICHAGES = [['TTC', 'En TTC (par défaut)', 'ce que le client paie'], ['HT', 'En HT', 'hors taxes']]

// Montant renvoyé par le serveur (« 40.50 ») affiché à la française (« 40,50 »)
const saisieDe = (p) => ({ ...p, indemnite_recouvrement: String(p.indemnite_recouvrement).replace('.', ',') })

// SCRUM-299 : rubrique « Facturation » de la page Paramètres, réservée au gestionnaire du centre (tuile cachée pour les
// autres comptes, le serveur refuse aussi). Saisies une seule fois, ces informations sont reprises sur les factures.
// « Annuler » remet les valeurs enregistrées ; « Enregistrer » contrôle RCS, IBAN, BIC, TVA et indemnité (mêmes
// messages que le serveur) avant d'envoyer.
export function CarteFacturation() {
  const [parametres, setParametres] = useState(null)
  const [saisie, setSaisie] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [exporter, setExporter] = useState(false) // SCRUM-302 : export comptable de toutes les sessions
  const toast = useToast()

  useEffect(() => {
    let actif = true
    lireFacturation()
      .then((p) => { if (actif) { setParametres(p); setSaisie(saisieDe(p)) } })
      .catch((e) => { if (actif) setErreur(e.message) })
    return () => { actif = false }
  }, [])

  const changer = (nom, valeur) => {
    setSaisie((s) => ({ ...s, [nom]: valeur }))
    setErreurs((er) => ({ ...er, [nom]: undefined }))
  }

  function annuler() {
    setSaisie(saisieDe(parametres))
    setErreurs({})
    setErreur('')
  }

  async function enregistrer(e) {
    e.preventDefault()
    setErreur('')
    const controles = erreursFacturation(saisie)
    if (Object.keys(controles).length) {
      setErreurs(controles)
      return
    }
    setEnCours(true)
    try {
      const enregistres = await enregistrerFacturation(saisie)
      setParametres(enregistres)
      setSaisie(saisieDe(enregistres))
      setErreurs({})
      toast(MESSAGE_ENREGISTRE)
    } catch (err) {
      if (err.champs && Object.keys(err.champs).length) setErreurs(err.champs)
      else setErreur(err.message)
    } finally {
      setEnCours(false)
    }
  }

  // Champ texte : libellé, exemple, message d'erreur sous le champ
  const champ = (nom, libelle, { exemple, suffixe, aide, requis, max } = {}) => {
    const id = `fac-${nom}`
    const input = (
      <input id={id} type="text" autoComplete="off" value={saisie[nom]} placeholder={exemple} maxLength={max}
             onChange={(e) => changer(nom, e.target.value)} aria-invalid={erreurs[nom] ? true : undefined}
             aria-describedby={erreurs[nom] ? `${id}-err` : aide ? `${id}-aide` : undefined} />
    )
    return (
      <div className="par-champ">
        <label htmlFor={id}>{libelle}{requis && <span aria-hidden="true"> *</span>}</label>
        {suffixe ? <div className="fac-suffixe">{input}<span aria-hidden="true">{suffixe}</span></div> : input}
        {erreurs[nom]
          ? <span className="par-err" id={`${id}-err`}>{erreurs[nom]}</span>
          : aide && <span className="par-hint" id={`${id}-aide`}>{aide}</span>}
      </div>
    )
  }

  const liste = (nom, libelle, options) => (
    <div className="par-champ">
      <label htmlFor={`fac-${nom}`}>{libelle}</label>
      <select id={`fac-${nom}`} className="par-select" value={saisie[nom]} onChange={(e) => changer(nom, e.target.value)}
              aria-invalid={erreurs[nom] ? true : undefined}>
        {options.map(([valeur, texte]) => <option key={valeur} value={valeur}>{texte}</option>)}
      </select>
      {erreurs[nom] && <span className="par-err">{erreurs[nom]}</span>}
    </div>
  )

  return (
    <>
    <section className="card par-carte fac-export" aria-labelledby="fac-export-titre">
      <div className="par-carte-tete">
        <h3 id="fac-export-titre">Export comptable</h3>
        <p className="par-hint">Factures, avoirs et paiements de toutes vos sessions, en Excel ou CSV.</p>
      </div>
      <button type="button" className="btn btn-line" onClick={() => setExporter(true)}>Exporter</button>
    </section>
    {exporter && <FenetreExportComptable onFermer={() => setExporter(false)} />}
    <section className="card par-carte">
      {erreur && <p className="par-erreur" role="alert">{erreur}</p>}
      {saisie && (
        <form className="fac-form" onSubmit={(e) => { void enregistrer(e) }} noValidate>
          <p className="fac-info"><span aria-hidden="true">ℹ</span> Saisies une seule fois, ces informations sont reprises
            sur toutes les factures. Modifier un paramètre ne change pas les factures déjà envoyées.</p>
          <div className="par-sec">
            <h3>Identité légale</h3>
            <div className="par-grille par-grille-2">
              {liste('forme_juridique', 'Forme juridique', FORMES)}
              {champ('capital_social', 'Capital social', { suffixe: '€', max: 30 })}
              {champ('rcs', 'RCS (ville + n°)', { exemple: 'ex. Lyon 123 456 789', requis: true, max: 100 })}
              {champ('tva_intracommunautaire', 'N° de TVA intracommunautaire', { exemple: 'ex. FR12 123456789', max: 20 })}
            </div>
          </div>
          <div className="par-sec">
            <h3>Banque</h3>
            <div className="par-grille par-grille-2">
              {champ('iban', 'IBAN', { exemple: 'FR76 …', requis: true, max: 42 })}
              {champ('bic', 'BIC', { exemple: '8 ou 11 caractères', requis: true, max: 14 })}
            </div>
          </div>
          <div className="par-sec">
            <h3>TVA</h3>
            <label className="fac-case">
              <input type="checkbox" checked={saisie.exonere_tva} onChange={(e) => changer('exonere_tva', e.target.checked)} />
              <span>Exonéré de TVA (formation professionnelle continue, art. 261-4-4° a du CGI)
                <span className="par-hint">Coché : TVA 0 % et mention d’exonération. Décoché : TVA 20 %.</span></span>
            </label>
          </div>
          <fieldset className="par-sec fac-affichage">
            <legend>Affichage des montants</legend>
            <div className="fac-choix">
              {AFFICHAGES.map(([valeur, titre, detail]) => (
                <label key={valeur} className={`fac-option${saisie.affichage_montants === valeur ? ' on' : ''}`}>
                  <input type="radio" name="affichage_montants" value={valeur} checked={saisie.affichage_montants === valeur}
                         onChange={() => changer('affichage_montants', valeur)} />
                  <b>{titre}</b><span>{detail}</span>
                </label>
              ))}
            </div>
            <p className="par-hint">S’applique à la carte « À facturer » et à la liste des factures. « En attente de paiement »
              et « Encaissé » restent toujours en TTC. Si vous êtes exonéré de TVA, HT = TTC.</p>
          </fieldset>
          <div className="par-sec">
            <h3>Valeurs par défaut</h3>
            <div className="par-grille par-grille-2">
              {liste('delai_paiement', 'Délai de paiement', DELAIS)}
              {champ('indemnite_recouvrement', 'Indemnité de recouvrement', { suffixe: '€', aide: 'Clients professionnels uniquement', max: 12 })}
            </div>
            {champ('penalites_retard', 'Pénalités de retard', { max: 255 })}
          </div>
          <p className="par-hint fac-mention"><span aria-hidden="true">🔒</span> Visible par le gestionnaire uniquement.
            L’IBAN n’apparaît jamais dans les journaux.</p>
          <div className="par-actions">
            <button type="button" className="btn btn-line" onClick={annuler}>Annuler</button>
            <button type="submit" className="btn btn-primary" disabled={enCours}>{enCours ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </form>
      )}
    </section>
    </>
  )
}
