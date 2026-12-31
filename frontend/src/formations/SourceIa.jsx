import { sourceIa } from './serviceIA'

// SCRUM-308 (RG-IA4) : source d'un champ rempli par l'IA, à côté de son libellé
export default function SourceIa({ code, nomSource }) {
  if (!code) return null
  const { texte, repris, modifie } = sourceIa(code, nomSource)
  return <span className={['ia-source', repris && 'repris', modifie && 'modifie'].filter(Boolean).join(' ')}>{texte}</span>
}
