import type {WebPluginContext} from '@clusterio/web_ui';
import {CHANNEL_INPUT, TEMPLATE_INPUT} from '../index.js';
import ChannelInput from './ChannelInput.js';
import InstanceChannels from './InstanceChannels.js';
import TemplateInput from './TemplateInput.js';

/* The plugin's part of the Clusterio dashboard: the inputs of its config fields, and the list
 * of every instance's channel on the controller page.
 */
export default async function(context: WebPluginContext) {
    const {control, plugin} = context;

    control.hooks.inputComponents.attach(plugin.name, () => ({
        [CHANNEL_INPUT]: ChannelInput,
        [TEMPLATE_INPUT]: TemplateInput,
    }));
    control.hooks.extensionComponents.attach(plugin.name, () => ({
        ControllerPage: InstanceChannels,
    }));
}
