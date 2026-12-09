const { AsyncLocalStorage } = require('node:async_hooks');
const mongoose = require('mongoose');
const tenantContext = new AsyncLocalStorage();

function getClanId(value) {
    const raw = value && typeof value === 'object' && value._id ? value._id : value;
    if (!raw || !mongoose.isValidObjectId(raw)) {
        const error = new Error('Thiếu hoặc mã dòng họ không hợp lệ.');
        error.status = 400; error.code = 'INVALID_CLAN_CONTEXT'; throw error;
    }
    return new mongoose.Types.ObjectId(String(raw));
}
function runWithClanContext(clanId, callback) {
    return tenantContext.run({ clanId: getClanId(clanId) }, callback);
}
function currentClanId() {
    const context = tenantContext.getStore();
    return context?.clanId || null;
}
function tenantFilter(clan, filter = {}) {
    const clanId = getClanId(clan);
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new TypeError('Điều kiện truy vấn không hợp lệ.');
    if (filter.clanId && String(filter.clanId) !== String(clanId)) {
        const error = new Error('Không được truy vấn dữ liệu ngoài phạm vi dòng họ hiện tại.');
        error.status = 403; error.code = 'CROSS_CLAN_QUERY_BLOCKED'; throw error;
    }
    return { ...filter, clanId };
}
function assertNoClanOverride(value, clanId) {
    if (!value || typeof value !== 'object') return;
    const candidates = [value.clanId, value.$set?.clanId, value.$setOnInsert?.clanId, value.$unset?.clanId];
    for (const candidate of candidates) {
        if (candidate !== undefined && candidate !== null && String(candidate) !== String(clanId)) {
            const error = new Error('Không được thay đổi clanId của bản ghi.');
            error.status = 403; error.code = 'CROSS_CLAN_WRITE_BLOCKED'; throw error;
        }
    }
    if (value.$unset?.clanId !== undefined || value.$rename?.clanId !== undefined) {
        const error = new Error('Không được xóa clanId khỏi bản ghi.');
        error.status = 403; error.code = 'TENANT_KEY_IMMUTABLE'; throw error;
    }
}
function tenantPlugin(schema) {
    const queryOps = ['find','findOne','countDocuments','distinct','updateOne','updateMany','findOneAndUpdate',
        'findOneAndDelete','findOneAndRemove','deleteOne','deleteMany','replaceOne','findOneAndReplace'];
    for (const operation of queryOps) {
        schema.pre(operation, function tenantQueryScope() {
            const clanId = currentClanId();
            if (!clanId) {
                const error = new Error('Truy vấn dữ liệu dòng họ bị từ chối vì thiếu tenant context.');
                error.status = 403; error.code = 'TENANT_CONTEXT_REQUIRED'; throw error;
            }
            const filter = this.getFilter();
            assertNoClanOverride(filter, clanId);
            this.setQuery({ ...filter, clanId });
            const update = this.getUpdate?.();
            if (update) {
                if (Array.isArray(update)) {
                    const error = new Error('Không cho phép pipeline update trong tenant scope.');
                    error.status = 403; error.code = 'TENANT_UPDATE_PIPELINE_BLOCKED'; throw error;
                }
                assertNoClanOverride(update, clanId);
                if (operation === 'replaceOne' || operation === 'findOneAndReplace') {
                    if (update.clanId && String(update.clanId) !== String(clanId)) {
                        const error = new Error('Không được thay thế bản ghi thuộc dòng họ khác.');
                        error.status = 403; error.code = 'CROSS_CLAN_WRITE_BLOCKED'; throw error;
                    }
                    this.setUpdate({ ...update, clanId });
                } else if (this.getOptions().upsert) {
                    this.setUpdate({ ...update, $setOnInsert: { ...(update.$setOnInsert || {}), clanId } });
                }
            }
        });
    }
    schema.pre('save', function tenantSaveScope() {
        const clanId = currentClanId();
        if (!clanId) {
            const error = new Error('Ghi dữ liệu dòng họ bị từ chối vì thiếu tenant context.');
            error.status = 403; error.code = 'TENANT_CONTEXT_REQUIRED'; throw error;
        }
        if (this.clanId && String(this.clanId) !== String(clanId)) {
            const error = new Error('Không được ghi dữ liệu sang dòng họ khác.');
            error.status = 403; error.code = 'CROSS_CLAN_WRITE_BLOCKED'; throw error;
        }
        this.clanId = clanId;
    });
    schema.pre('insertMany', function tenantInsertMany(next, docs) {
        const clanId = currentClanId();
        if (!clanId) return next(Object.assign(new Error('Thiếu tenant context.'), { status: 403, code: 'TENANT_CONTEXT_REQUIRED' }));
        try {
            for (const doc of docs) {
                if (doc.clanId && String(doc.clanId) !== String(clanId)) {
                    throw Object.assign(new Error('Không được chèn dữ liệu sang dòng họ khác.'), { status: 403, code: 'CROSS_CLAN_WRITE_BLOCKED' });
                }
                doc.clanId = clanId;
            }
            next();
        } catch (error) { next(error); }
    });
    schema.pre('bulkWrite', function tenantBulkWriteScope(next, operations) {
        const clanId = currentClanId();
        if (!clanId) return next(Object.assign(new Error('Bulk write bị từ chối vì thiếu tenant context.'), { status: 403, code: 'TENANT_CONTEXT_REQUIRED' }));
        try {
            for (const operation of operations) {
                const [kind, spec] = Object.entries(operation)[0] || [];
                if (!kind || !spec) continue;
                if (kind === 'insertOne') {
                    if (spec.document.clanId && String(spec.document.clanId) !== String(clanId)) throw Object.assign(new Error('Ghi chéo dòng họ bị từ chối.'), { status: 403, code: 'CROSS_CLAN_WRITE_BLOCKED' });
                    spec.document.clanId = clanId;
                } else {
                    spec.filter = { ...(spec.filter || {}), clanId };
                    if (kind === 'replaceOne') {
                        if (spec.replacement.clanId && String(spec.replacement.clanId) !== String(clanId)) throw Object.assign(new Error('Thay thế chéo dòng họ bị từ chối.'), { status: 403, code: 'CROSS_CLAN_WRITE_BLOCKED' });
                        spec.replacement.clanId = clanId;
                    } else if (spec.update) {
                        if (Array.isArray(spec.update)) {
                            throw Object.assign(new Error('Không cho phép pipeline update trong bulkWrite tenant scope.'), { status: 403, code: 'TENANT_UPDATE_PIPELINE_BLOCKED' });
                        }
                        assertNoClanOverride(spec.update, clanId);
                        spec.update.$setOnInsert = { ...(spec.update.$setOnInsert || {}), clanId };
                    }
                }
            }
            next();
        } catch (error) { next(error); }
    });
    schema.pre('estimatedDocumentCount', function tenantEstimatedCountBlocked() {
        const error = new Error('estimatedDocumentCount không được dùng trong phạm vi dòng họ.');
        error.status = 403; error.code = 'TENANT_UNSCOPED_COUNT_BLOCKED'; throw error;
    });
    schema.pre('aggregate', function tenantAggregateScope() {
        const clanId = currentClanId();
        if (!clanId) {
            const error = new Error('Aggregate bị từ chối vì thiếu tenant context.');
            error.status = 403; error.code = 'TENANT_CONTEXT_REQUIRED'; throw error;
        }
        const pipeline = this.pipeline();
        if (pipeline.some(stage => stage.$out || stage.$merge)) {
            const error = new Error('Không cho phép aggregate ghi ra collection khác trong tenant scope.');
            error.status = 403; error.code = 'TENANT_AGGREGATE_WRITE_BLOCKED'; throw error;
        }
        const tenantCollections = new Set(['activities','members','archive_items','clan_book_contents',
            'contributionrequests','mapfeatures','member_sequences','member_timeline_milestones','posts','member_audits']);
        const secureNestedPipeline = stages => {
            for (const stage of stages) {
                if (stage.$lookup && tenantCollections.has(stage.$lookup.from)) {
                    const lookup = stage.$lookup;
                    lookup.pipeline = lookup.pipeline || [];
                    lookup.pipeline.unshift({ $match: { clanId } });
                }
                if (stage.$unionWith) {
                    if (typeof stage.$unionWith === 'string' && tenantCollections.has(stage.$unionWith)) {
                        stage.$unionWith = { coll: stage.$unionWith, pipeline: [{ $match: { clanId } }] };
                    } else if (stage.$unionWith.coll && tenantCollections.has(stage.$unionWith.coll)) {
                        stage.$unionWith.pipeline = stage.$unionWith.pipeline || [];
                        stage.$unionWith.pipeline.unshift({ $match: { clanId } });
                    }
                }
                if (stage.$graphLookup && tenantCollections.has(stage.$graphLookup.from)) {
                    stage.$graphLookup.restrictSearchWithMatch = {
                        ...(stage.$graphLookup.restrictSearchWithMatch || {}), clanId
                    };
                }
                if (stage.$facet) Object.values(stage.$facet).forEach(secureNestedPipeline);
            }
        };
        secureNestedPipeline(pipeline);
        const match = { $match: { clanId } };
        if (pipeline[0]?.$geoNear) pipeline.splice(1, 0, match);
        else if (pipeline[0]?.$search || pipeline[0]?.$searchMeta) pipeline.splice(1, 0, match);
        else pipeline.unshift(match);
    });
}
module.exports = { getClanId, tenantFilter, runWithClanContext, currentClanId, tenantPlugin };
