import { useEffect, useRef, useState } from 'react'
import { compteConnecte } from '../compte/serviceCompte'
import SuggestionEmail from '../components/SuggestionEmail'
import { useToast } from '../components/toastContext'
import { useVerificationEmail } from '../components/verificationEmail'
import {
  enregistrerParametresEmails, erreurAdresse, insererEtiquette, lireParametresEmails, MESSAGE_ENREGISTRE,
} from './serviceEmails'

// SCRUM-206 : bloc « E-mails » de la page Paramètres, réservé au gestionnaire du centre (masqué pour les autres comptes,
// le serveur refuse aussi). Adresse obligatoire et au format e-mail ; objet et texte pré-remplis avec le texte standard ;
// un clic sur une étiquette l'insère dans le texte, à l'endroit du curseur. « Rétablir le texte d'origine » remet
// l'objet et le texte standard, enregistrés au clic sur « Enregistrer ».
export function CarteEmails() {
  const [gestionnaire, setGestionnaire] = useState(false)
  const [parametres, setParametres] = useState(null)
  const [saisie, setSaisie] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const texteRef = useRef(null)
  const curseur = useRef(null)
  const toast = useToast()

  useEffect(() => {
    let actif = true
    compteConnecte().then((compte) => {
      if (!actif || compte?.role !== 'GESTIONNAIRE') return
      setGestionnaire(true)
      lireParametresEmails()
        .then((p) => { if (actif) { setParametres(p); setSaisie(p) } })
        .catch((e) => { if (actif) setErreur(e.message) })
    })
    return () => { actif = false }
  }, [])

  // Après une étiquette insérée, le curseur se place juste après elle
  useEffect(() => {
    if (curseur.current !== null && texteRef.current) {
      texteRef.current.focus()
      texteRef.current.setSelectionRange(curseur.current, curseur.current)
      curseur.current = null
    }
  }, [saisie])

  // SCRUM-200 critère 7 : domaine de l'adresse du centre vérifié en quittant le champ (comme les fiches)
  const verification = useVerificationEmail(
    (k, valeur) => { setSaisie((s) => ({ ...s, [k]: valeur })); setErreurs((er) => ({ ...er, [k]: undefined })) },
    (k, message) => setErreurs((er) => ({ ...er, [k]: message })),
  )

  if (!gestionnaire) return null

  const modifier = (champ) => (e) => {
    setSaisie((s) => ({ ...s, [champ]: e.target.value }))
    setErreurs((er) => ({ ...er, [champ]: undefined }))
  }

  function inserer(etiquette) {
    const zone = texteRef.current
    const { texte, curseur: position } = insererEtiquette(saisie.texte_email, etiquette, zone?.selectionStart, zone?.selectionEnd)
    curseur.current = position
    setSaisie((s) => ({ ...s, texte_email: texte }))
  }

  function retablir() {
    setSaisie((s) => ({ ...s, ...parametres.standard }))
    setErreurs((er) => ({ ...er, objet_email: undefined, texte_email: undefined }))
  }

  async function enregistrer(e) {
    e.preventDefault()
    setErreur('')
    const adresse = erreurAdresse(saisie.email_envoi)
    if (adresse) {
      setErreurs({ email_envoi: adresse })
      return
    }
    setEnCours(true)
    try {
      const enregistres = await enregistrerParametresEmails(saisie)
      setParametres(enregistres)
      setSaisie(enregistres)
      setErreurs({})
      toast(MESSAGE_ENREGISTRE)
    } catch (err) {
      if (err.champs && Object.keys(err.champs).length) setErreurs(err.champs)
      else setErreur(err.message)
    } finally {
      setEnCours(false)
    }
  }

  const champ = (id, nom) => ({
    id, value: saisie[nom], onChange: modifier(nom), 'aria-invalid': erreurs[nom] ? true : undefined,
    'aria-describedby': erreurs[nom] ? `${id}-err` : undefined,
  })

  return (
    // SCRUM-303 : titre porté par la rubrique « E-mails » de la page Paramètres
    <section className="card par-carte">
      {erreur && <p className="par-erreur" role="alert">{erreur}</p>}
      {saisie && (
        <form className="par-emails" onSubmit={(e) => { void enregistrer(e) }} noValidate>
          <div className="par-champ">
            <label htmlFor="par-adresse">Adresse e-mail du centre<span aria-hidden="true"> *</span></label>
            <input type="email" autoComplete="off" placeholder="Ex. : contact@organisme.fr" {...champ('par-adresse', 'email_envoi')}
                   onBlur={() => verification.verifier('email_envoi', saisie.email_envoi)} />
            <SuggestionEmail suggestion={verification.suggestions.email_envoi} onChoisir={() => verification.choisir('email_envoi')} />
            {erreurs.email_envoi
              ? <span className="par-err" id="par-adresse-err">{erreurs.email_envoi}</span>
              : <span className="par-hint">Vos envois partent de cette adresse et les réponses y arrivent.</span>}
          </div>
          <div className="par-champ">
            <label htmlFor="par-objet">Objet</label>
            <input type="text" autoComplete="off" {...champ('par-objet', 'objet_email')} />
            {erreurs.objet_email && <span className="par-err" id="par-objet-err">{erreurs.objet_email}</span>}
          </div>
          <div className="par-champ">
            <label htmlFor="par-texte">Texte de l’e-mail</label>
            <textarea rows={9} ref={texteRef} {...champ('par-texte', 'texte_email')} />
            {erreurs.texte_email && <span className="par-err" id="par-texte-err">{erreurs.texte_email}</span>}
            <div className="par-etiquettes" aria-label="Insérer dans le texte">
              {parametres.etiquettes.map((etiquette) => (
                <button type="button" key={etiquette} className="par-etiquette" onClick={() => inserer(etiquette)}>{etiquette}</button>
              ))}
            </div>
            <span className="par-hint">Un clic sur une étiquette l’insère dans le texte ; elle sera remplacée par la vraie valeur à l’envoi.</span>
          </div>
          <div className="par-actions">
            <button type="button" className="btn btn-line" onClick={retablir}>Rétablir le texte d’origine</button>
            <button type="submit" className="btn btn-primary" disabled={enCours}>{enCours ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </form>
      )}
    </section>
  )
}
