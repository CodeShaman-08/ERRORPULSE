import mongoose from 'mongoose';

const developerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 200,
    },
    // Jira Cloud: accountId. Jira Server/Data Center: username.
    jiraAccountId: {
      type: String,
      trim: true,
      default: null,
    },
  },
  { timestamps: true }
);

const Developer = mongoose.model('developer', developerSchema);

export default Developer;
