// Modified for Zhijian: standalone local tree and read-only session support.
import 'tailwindcss/preflight.css'
import { createRoot } from 'react-dom/client'
import ZhijianApp from './zhijian-app'

// Only the tree belongs to the local standalone entry.
const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root not found')
const root = createRoot(rootElement)
root.render(<ZhijianApp />)
