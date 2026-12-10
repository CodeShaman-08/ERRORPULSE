import mongoose from "mongoose";

const branchSchema = new mongoose.Schema({
    branchName:{
        type:String,
        required:true, 
        trim:true
    },
    apiKey:{
        type:String,
        required:true,
        unique:true,
        index:true
    },
    environment:{
        type:String,
        enum:['development','staging','production'],
        default:'production'
    },
    // Optional per-project Jira routing. Falls back to JIRA_PROJECT_KEY.
    jiraProjectKey:{
        type:String,
        trim:true,
        uppercase:true,
        default:null
    },
    jiraIssueType:{
        type:String,
        trim:true,
        default:'Bug'
    },
},
{ timestamps: true }
);
const branch = mongoose.model('branch',branchSchema);
export default branch;