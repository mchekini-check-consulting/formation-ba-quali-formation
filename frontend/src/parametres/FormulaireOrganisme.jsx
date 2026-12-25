import { useEffect, useState } from 'react'
import { useToast } from '../components/toastContext'
import { enregistrer, erreursSection, lire } from './serviceOrganisme'

// Un champ : libellé (« * » s'il est obligatoire), exemple, aide ou message d'erreur sous le champ (aria-describedby)
function Champ({ champ, valeur, erreur, onChange }) {
  const { nom, libelle, requis, exemple, aide, lectureSeule, max } = champ
  const id = `org-${nom}`
  const decrit = erreur ? `${id}-err` : aide ? `${id}-aide` : undefined
  return (
    <div className={`par-champ${champ.large ? ' org-large' : ''}`}>
      <label htmlFor={id}>{libelle}{requis && <span aria-hidden="true"> *</span>}</label>
      <input id={id} type={nom === 'email_contact' ? 'email' : 'text'} autoComplete="off" value={valeur} placeholder={exemple}
             readOnly={lectureSeule} maxLength={max} onChange={(e) => onChange(nom, e.target.value)}
             aria-invalid={erreur ? true : undefined} aria-describedby={decrit} />
      {erreur
        ? <span className="par-err" id={`${id}-err`}>{erreur}</span>
        : aide && <span className="par-hint" id={`${id}-aide`}>{aide}</span>}
    </div>
  )
}

// SCRUM-304 : formulaire commun aux rubriques Identité du centre, Contacts et référents, Conditions de vente. `section` :
// clé du serveur ; `blocs` : [{ titre, texte, champs: [{ nom, libelle, requis (message), exemple, aide, large, max }] }] ;
// `entete` / `apres` : contenus en plus (barre de progression, logo), qui reçoivent l'état du profil. « Annuler les
// modifications » remet les valeurs enregistrées ; « Enregistrer » contrôle (mêmes messages que le serveur) puis envoie.
export function FormulaireOrganisme({ section, blocs, entete, apres }) {
  const [enregistres, setEnregistres] = useState(null)
  const [etat, setEtat] = useState(null)
  const [saisie, setSaisie] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const toast = useToast()
  const champs = blocs.flatMap((b) => b.champs)

  const charger = (donnees) => {
    setEnregistres(donnees[section])
    setSaisie(donnees[section])
    setEtat(donnees.etat)
    setErreurs({})
  }

  useEffect(() => {
    let actif = true
    lire()
      .then((d) => {
        if (!actif) return
        setEnregistres(d[section])
        setSaisie(d[section])
        setEtat(d.etat)
      })
      .catch((e) => { if (actif) setErreur(e.message) })
    return () => { actif = false }
  }, [section])

  const changer = (nom, valeur) => {
    setSaisie((s) => ({ ...s, [nom]: valeur }))
    setErreurs((er) => ({ ...er, [nom]: undefined }))
  }

  function annuler() {
    setSaisie(enregistres)
    setErreurs({})
    toast('Modifications annulées')
  }

  async function envoyer(e) {
    e.preventDefault()
    setErreur('')
    const controles = erreursSection(champs, saisie)
    if (Object.keys(controles).length) {
      setErreurs(controles)
      toast('Corrigez les champs en orange')
      return
    }
    setEnCours(true)
    try {
      const valeurs = Object.fromEntries(champs.filter((c) => !c.lectureSeule).map((c) => [c.nom, saisie[c.nom].trim()]))
      charger(await enregistrer(section, valeurs))
      toast('Modifications enregistrées')
    } catch (err) {
      if (err.champs && Object.keys(err.champs).length) {
        setErreurs(err.champs)
        toast('Corrigez les champs en orange')
      } else setErreur(err.message)
    } finally {
      setEnCours(false)
    }
  }

  return (
    <>
      {erreur && <p className="par-erreur" role="alert">{erreur}</p>}
      {saisie && (
        <form className="org-form" onSubmit={(e) => { void envoyer(e) }} noValidate>
          {entete?.(etat)}
          {blocs.map((bloc) => (
            <section key={bloc.titre} className="card par-carte" aria-labelledby={`org-bloc-${bloc.champs[0].nom}`}>
              <div className="par-carte-tete">
                <h3 id={`org-bloc-${bloc.champs[0].nom}`}>{bloc.titre}</h3>
                <p className="par-hint">{bloc.texte}</p>
              </div>
              <div className="par-grille par-grille-2">
                {bloc.champs.map((c) => <Champ key={c.nom} champ={c} valeur={saisie[c.nom]} erreur={erreurs[c.nom]} onChange={changer} />)}
              </div>
            </section>
          ))}
          {apres}
          <div className="par-actions">
            <button type="button" className="btn btn-line" onClick={annuler}>Annuler les modifications</button>
            <button type="submit" className="btn btn-primary" disabled={enCours}>{enCours ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </form>
      )}
    </>
  )
}
