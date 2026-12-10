import mongoose from "mongoose";

const issueSchema = new mongoose.Schema({
    fingerprint: {
        type:String,
        required:true,
        unique:true,
        index:true
    },
    title: {
        type:String,
        required:true,
        trim:true
    },
    stackTrace: {
        type:String,
        default:''
    },
    branchId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'branch',
        default: null,
        index: true
    },
    assigneeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'developer',
        default: null,
        index: true
    },
    jiraIssueKey: {
        type: String,
        default: null,
        index: true
    },
    jiraIssueUrl: {
        type: String,
        default: null
    },
    jiraSyncStatus: {
        type: String,
        enum: ['NONE', 'PENDING', 'SYNCING', 'SYNCED', 'FAILED'],
        default: 'NONE',
        index: true
    },
    jiraSyncAttempts: {
        type: Number,
        default: 0
    },
    jiraNextAttemptAt: {
        type: Date,
        default: null
    },
    jiraLockedAt: {
        type: Date,
        default: null
    },
    jiraLastError: {
        type: String,
        default: null
    },
    jiraSyncedAt: {
        type: Date,
        default: null
    },
    count : {
        type:Number,
        default:1
    },
    status:{
        type:String,
        enum:['UNRESOLVED','IN_PROGRESS','RESOLVED'],
        default:'UNRESOLVED'
    },
    firstSeen: {
        type:Date,
        default:Date.now
    },
    lastSeen: {
        type:Date,
        default:Date.now
    },
}, 
{
    timestamps:true
});

// Outbox claim query used by the Jira sync worker.
issueSchema.index({ jiraSyncStatus: 1, jiraNextAttemptAt: 1 });

const issue = mongoose.model('issue',issueSchema);
export default issue;