// The few React-style event names the app's screens rely on, without loading preact/compat (about 2 kB
// gzipped in the main bundle). Until 26 Dec compat was in the main bundle for createPortal, and its global hook
// also did these renames for every element, so the screens were written against them:
//   onChange on a text input or textarea fires on every key (as onInput), onFocus/onBlur listen to
//   focusin/focusout, onDoubleClick listens to dblclick.
// Same rules as compat's handleDomVNode for these names; nothing else is changed.
import { options } from 'preact';

const NOT_TEXT = /fil|che|rad/i;
const prev = options.vnode;
options.vnode = (vnode) => {
  const type = vnode.type;
  const props = vnode.props;
  if (typeof type === 'string' && props) {
    let out = null;
    for (const k in props) {
      if (k.length < 6 || k[0] !== 'o' || k[1] !== 'n') continue;
      const lc = k.toLowerCase();
      let to = null;
      if (lc === 'onchange' && (type === 'input' || type === 'textarea') && !NOT_TEXT.test(props.type || '')) to = 'oninput';
      else if (lc === 'onfocus') to = 'onfocusin';
      else if (lc === 'onblur') to = 'onfocusout';
      else if (lc === 'ondoubleclick') to = 'ondblclick';
      if (!to) continue;
      out = out || { ...props };
      delete out[k];
      // compat keeps both handlers when an element has onInput and onChange: the second runs as a capture listener
      if (to === 'oninput' && (out.onInput || out.oninput)) to = 'oninputCapture';
      out[to] = props[k];
    }
    if (out) vnode.props = out;
  }
  if (prev) prev(vnode);
};
