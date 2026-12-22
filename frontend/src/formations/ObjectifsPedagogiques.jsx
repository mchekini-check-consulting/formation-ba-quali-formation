import { useEffect, useRef, useState } from 'react'
import Icone from '../components/Icone'
import { lettre, listeNumeros, memeObjectif, objectifsSequence, objList, sequencesObjectif, VERBE_FLOU } from './catalogue'

const majuscule = (x) => x[0].toUpperCase() + x.slice(1)

// SCRUM-110 : « Travaillé dans la séquence 1 » / « Pas encore relié à une séquence »
function texteSequences(n) {
  if (!n.length) return <small>Pas encore relié à une séquence</small>
  return <small className="ok">Travaillé dans {n.length > 1 ? 'les séquences' : 'la séquence'} {listeNumeros(n)}</small>
}

// Bloc « Objectifs » de l'assistant (SCRUM-110, RG-110-1 à RG-110-5) : objectifs ajoutés un par un, avec leur lettre.
// onChange(objectifs, modules) : les séquences suivent quand un objectif est modifié ou supprimé (RG-110-4).
function ObjectifsPedagogiques({ form, onChange }) {
  const vals = form.values, objs = objList(vals), mods = vals.modules || []
  const [saisie, setSaisie] = useState('')
  const [edition, setEdition] = useState(null) // { i, texte }
  const [message, setMessage] = useState(null) // { warn, texte }
  // Le champ de modification prend le curseur quand on clique sur le crayon
  const champEdition = useRef(null)
  const ligneEditee = edition?.i
  useEffect(() => { if (ligneEditee !== undefined) champEdition.current?.focus() }, [ligneEditee])

  // Les séquences gardent leurs objectifs par libellé : `remap(i)` donne le nouveau libellé (ou null : lien retiré)
  const enregistrer = (nouveaux, remap) => onChange(nouveaux, mods.map((m) => ({
    ...m, objectifs: objectifsSequence(m, objs).map(remap).filter(Boolean),
  })))
  const pareil = (i) => objs[i]

  const ajouter = () => {
    const v = saisie.trim()
    if (!v) return // RG-110-3 : un objectif vide n'est pas ajouté
    if (objs.some((o) => memeObjectif(o, v))) { setMessage({ warn: true, texte: 'Cet objectif existe déjà.' }); return }
    const verbe = VERBE_FLOU.exec(v)
    setMessage(verbe ? { warn: true, texte: `« ${majuscule(verbe[1].toLowerCase())} » est difficile à évaluer. Préférez un verbe observable, par exemple identifier, expliquer, appliquer. L'objectif a quand même été ajouté.` } : null)
    enregistrer([...objs, majuscule(v)], pareil)
    setSaisie('')
  }
  const validerEdition = () => {
    const v = edition.texte.trim(), i = edition.i
    if (v && objs.some((o, j) => j !== i && memeObjectif(o, v))) { setMessage({ warn: true, texte: 'Cet objectif existe déjà.' }); return }
    if (v && v !== objs[i]) {
      const nouveaux = objs.map((o, j) => (j === i ? majuscule(v) : o))
      enregistrer(nouveaux, (j) => nouveaux[j])
    }
    setEdition(null)
    setMessage(null)
  }
  const supprimer = (i) => {
    const nouveaux = objs.filter((_, j) => j !== i)
    enregistrer(nouveaux, (j) => (j === i ? null : objs[j]))
    setEdition(null)
    setMessage({ warn: false, texte: i < nouveaux.length ? `Objectif ${lettre(i)} supprimé, ainsi que ses liens. Les lettres suivantes ont été décalées.` : `Objectif ${lettre(i)} supprimé, ainsi que ses liens.` })
  }

  return (
    <div className="q obj-bloc">
      <span className="obj-nb">{objs.length} {objs.length > 1 ? 'objectifs' : 'objectif'}</span>
      {objs.length === 0 && <p className="seq-empty obj-vide">Aucun objectif pour l'instant. Ajoutez-les un par un ci-dessous.</p>}
      {objs.length > 0 && (
        <ul className="obj-liste" aria-label="Objectifs pédagogiques">
          {objs.map((o, i) => (
            <li className="obj-ligne" key={o}>
              <span className="obj-l">{lettre(i)}</span>
              {edition?.i === i ? <>
                <input className="inp" aria-label={`Modifier l’objectif ${lettre(i)}`} ref={champEdition} value={edition.texte} onChange={(e) => setEdition({ i, texte: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); validerEdition() } if (e.key === 'Escape') { e.stopPropagation(); setEdition(null) } }} />
                <button type="button" className="btn btn-primary btn-sm" onClick={validerEdition}>Enregistrer</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdition(null)}>Annuler</button>
              </> : <>
                <span className="obj-tx">{o}{texteSequences(sequencesObjectif(i, vals))}</span>
                <button type="button" className="ms-btn" aria-label={`Modifier l’objectif ${lettre(i)}`} onClick={() => { setEdition({ i, texte: o }); setMessage(null) }}><Icone nom="pen" taille={16} /></button>
                <button type="button" className="ms-btn del" aria-label={`Supprimer l’objectif ${lettre(i)}`} onClick={() => supprimer(i)}><Icone nom="trash" taille={16} /></button>
              </>}
            </li>
          ))}
        </ul>
      )}
      <label className="obj-lab" htmlFor="obj-nouveau">Nouvel objectif</label>
      <div className="obj-ajout">
        <input className="inp" id="obj-nouveau" placeholder="Ex. Rédiger une user story" autoComplete="off" value={saisie}
          onChange={(e) => setSaisie(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ajouter() } }} />
        <button type="button" className="btn btn-primary" onClick={ajouter}><Icone nom="plus" taille={16} epaisseur={2.6} />Ajouter un objectif</button>
      </div>
      <span className="help obj-conseil"><Icone nom="info" taille={14} />Conseil : commencez par un verbe d'action (rédiger, expliquer, analyser, présenter…).</span>
      {message && <output className={`obj-msg ${message.warn ? 'warn' : ''}`}>{message.warn && <Icone nom="alert" taille={16} />}<span>{message.texte}</span></output>}
    </div>
  )
}

export default ObjectifsPedagogiques
