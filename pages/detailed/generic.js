const fsp = require('fs').promises;
const { JSDOM } = require('jsdom');
const { findBackup } = require('../../utils');

/**
 * Create temporary json file (<event-id>_generic.json) for each event with generic event data.
 *
 * @param {string} url leekduck.com url for eventspecfic website.
 * @param {string} id unique event id string.
 * @param {dict} bkp parsed event_min.json. Used for get fallback data, if anything goes wrong.
 * @return {Promise} -
 */
async function get(url, id, bkp) {
    try {
        const dom = await JSDOM.fromURL(url, {});

        var generic = {
            hasSpawns: false,
            hasFieldResearchTasks: false,
            description: ""
        };
        // For events with specific spawns, there is a h2 heading element with id 'spawns'
        if (dom.window.document.getElementById('spawns') !== null)
            generic.hasSpawns = true;
        // For events with specific field research tasks, there is a h2 heading element with id 'field-research-tasks'
        if (dom.window.document.getElementById('field-research-tasks') !== null)
            generic.hasFieldResearchTasks = true;

        var descEl = dom.window.document.querySelector('.event-description');
        if (descEl) {
            generic.description = descEl.textContent.trim().replace(/\n{3,}/g, '\n\n');
        }

        await fsp.writeFile(`files/temp/${id}_generic.json`, JSON.stringify({ id: id, type: "generic", data: generic }));
    } catch (err) {
        console.error(err);
        // on error, go through backup data and search for matching event to use backup data as fallback
        var backup = findBackup(bkp, id, 'generic');
        if (backup) {
            await fsp.writeFile(`files/temp/${id}_generic.json`, JSON.stringify({ id: id, type: "generic", data: backup }));
        }
    }
}

module.exports = { get }
