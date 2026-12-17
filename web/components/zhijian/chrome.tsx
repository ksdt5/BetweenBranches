import {text} from './locale'
import type { TreeProps } from '../../../shared/zhijian'
import { Icon } from './icons'

export function Brand() {
  return <div className="ef-brand"><Icon name="tree" size={23} /><b>枝间</b></div>
}

export function Preferences({hide, night, toggleHide, toggleNight}: TreeProps['settings']) {
  const privacy = hide ? text.show : text.hide
  const theme = night ? text.day : text.night
  return <>
    <button aria-label={privacy} aria-pressed={hide} title={privacy} onClick={toggleHide}>
      <Icon name={hide ? 'hidden' : 'eye'} size={19} />
    </button>
    <button aria-label={theme} title={theme} onClick={toggleNight}>
      <Icon name={night ? 'sun' : 'moon'} size={19} />
    </button>
  </>
}
