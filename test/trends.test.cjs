const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

// Exercise the real service and detector without loading .env, SDKs or scrapers.
function load(file, deps) {
    const source = readFileSync(require.resolve(file), 'utf8');
    const module = {};
    runInNewContext(source, { module, require: id => deps[id] });
    return module.exports;
}

function setup(twitter, payload) {
    const calls = [];
    const deps = {
        '../config/config': { twitter },
        '../utils/logger': { info() {}, warn() {}, error() {} },
        axios: { async request(options) { calls.push(options); return { data: payload }; } }
    };
    const service = load('../src/services/twitterApiIo', deps);
    deps['../services/twitterApiIo'] = service;
    const detector = load('../src/modules/trendDetection', deps);
    detector.tryOfficialAPI = detector.tryTikTokApi = async () => [];
    return { service, detector, calls };
}

test('both detectors credit the chosen trend source and keep rank weighting', async () => {
    const { detector, calls } = setup({ blipbirdKey: 'read', twitterApiIoKey: 'old' }, {
        trends: [{ trend: { name: 'Example', rank: 2 } }]
    });
    for (const method of ['detectTrend', 'detectXTrends']) {
        const result = await detector[method]('Nigeria');
        assert.equal(result.sourcesUsed.join(), 'BLIPBIRD');
        assert.equal(result.volume, 0);
        assert.equal(result.topic, 'Example');
    }
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.blipbird.com/twitter/trends');
    assert.equal(calls[0].params.woeid, 23424908);
    assert.equal(calls[0].headers['X-API-Key'], 'read');
    assert.equal(calls[0].maxRedirects, 0);
    assert.equal(detector.weights.BLIPBIRD, detector.weights.TWITTER_API_IO);
});

test('a trend key alone cannot authorize login or posting', async () => {
    const { service, calls } = setup({ blipbirdKey: 'read' });
    await assert.rejects(service.postTweet('test'), /Key is not configured/);
    assert.equal(calls.length, 0);
});

test('a provider error contributes no trends and makes no fallback request', async () => {
    const { service, calls } = setup({ blipbirdKey: 'read' }, {
        status: 'error', trends: [{ name: 'Ignore' }]
    });
    assert.equal((await service.getTrends(1)).length, 0);
    assert.equal(calls.length, 1);
});

test('legacy configuration keeps the original host and response shape', async () => {
    const { service, calls } = setup({ twitterApiIoKey: 'old' }, [{ name: 'Local', tweet_volume: 75 }]);
    assert.equal((await service.getTrends(1))[0].volume, 75);
    assert.equal(calls[0].url, 'https://api.twitterapi.io/twitter/trends');
    assert.equal(calls[0].headers['X-API-Key'], 'old');
});
