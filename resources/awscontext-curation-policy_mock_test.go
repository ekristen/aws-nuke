package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_awscontext"
)

const (
	testAWSContextCurationPolicyARN1 = "arn:aws:context:us-east-1:012345678901:curation-policy/policy-1"
	testAWSContextCurationPolicyARN2 = "arn:aws:context:us-east-1:012345678901:curation-policy/policy-2"
	testAWSContextCurationPolicyARN3 = "arn:aws:context:us-east-1:012345678901:curation-policy/policy-3"

	testAWSContextDefaultCurationPolicyARN = "arn:aws:context:us-east-1:012345678901:curation-policy/" +
		"system-default-curation-policy"
	testAWSContextSystemCurationPolicyARN = "arn:aws:context:us-east-1:012345678901:curation-policy/" +
		"system-other-policy"
)

// The lister returns every policy. Filter decides which are kept, so the test checks both.
func Test_Mock_AWSContextCurationPolicy_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	testTags := func(arn string, tags map[string]string) *gomock.Call {
		return mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(arn),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: tags,
			}, nil)
	}

	gomock.InOrder(
		mockSvc.EXPECT().
			ListCurationPolicies(gomock.Any(), gomock.Eq(&awscontext.ListCurationPoliciesInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&awscontext.ListCurationPoliciesOutput{
				Items: []awscontexttypes.CurationPolicySummary{
					{
						Id:                     ptr.String("policy-1"),
						Arn:                    ptr.String(testAWSContextCurationPolicyARN1),
						Name:                   ptr.String("policy-name"),
						Status:                 awscontexttypes.CurationPolicyStatusActive,
						CreatedAt:              &created,
						UpdatedAt:              &updated,
						LastPublishedVersion:   ptr.String("2"),
						AutoRejectAfterSeconds: ptr.Int64(86400),
					},
					{
						// The default policy AWS Context creates with the first agent context.
						Id:     ptr.String("system-default-curation-policy"),
						Arn:    ptr.String(testAWSContextDefaultCurationPolicyARN),
						Name:   ptr.String("Review-trace-and-grounding-changes"),
						Status: awscontexttypes.CurationPolicyStatusActive,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		testTags(testAWSContextCurationPolicyARN1, map[string]string{"env": "test"}),
		testTags(testAWSContextDefaultCurationPolicyARN, map[string]string{}),
		mockSvc.EXPECT().
			ListCurationPolicies(gomock.Any(), gomock.Eq(&awscontext.ListCurationPoliciesInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&awscontext.ListCurationPoliciesOutput{
				Items: []awscontexttypes.CurationPolicySummary{
					{
						Id:     ptr.String("policy-2"),
						Arn:    ptr.String(testAWSContextCurationPolicyARN2),
						Name:   ptr.String("draft-policy"),
						Status: awscontexttypes.CurationPolicyStatusDraft,
					},
					{
						Id:     ptr.String("system-other-policy"),
						Arn:    ptr.String(testAWSContextSystemCurationPolicyARN),
						Status: awscontexttypes.CurationPolicyStatusActive,
					},
					{
						Id:     ptr.String("policy-3"),
						Arn:    ptr.String(testAWSContextCurationPolicyARN3),
						Status: awscontexttypes.CurationPolicyStatusDeleted,
					},
					{
						// Without an ARN, no tags are looked up.
						Id:     ptr.String("policy-4"),
						Status: awscontexttypes.CurationPolicyStatusDraft,
					},
				},
			}, nil),
		testTags(testAWSContextCurationPolicyARN2, nil),
		testTags(testAWSContextSystemCurationPolicyARN, nil),
		testTags(testAWSContextCurationPolicyARN3, nil),
	)

	lister := &AWSContextCurationPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 6)

	first := resources[0].(*AWSContextCurationPolicy)
	a.Equal("policy-1", *first.ID)
	a.Equal(testAWSContextCurationPolicyARN1, *first.ARN)
	a.Equal("policy-name", *first.Name)
	a.Equal(awscontexttypes.CurationPolicyStatusActive, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal("2", *first.LastPublishedVersion)
	a.Equal(int64(86400), *first.AutoRejectAfterSeconds)
	a.Equal(map[string]string{"env": "test"}, first.Tags)
	a.NoError(first.Filter())

	defaultPolicy := resources[1].(*AWSContextCurationPolicy)
	a.Equal("system-default-curation-policy", *defaultPolicy.ID)
	a.EqualError(defaultPolicy.Filter(), "cannot delete AWS-created default curation policy")

	draft := resources[2].(*AWSContextCurationPolicy)
	a.Equal("policy-2", *draft.ID)
	a.Equal(awscontexttypes.CurationPolicyStatusDraft, draft.Status)
	a.Nil(draft.LastPublishedVersion)
	a.Nil(draft.AutoRejectAfterSeconds)
	a.Nil(draft.Tags)
	a.NoError(draft.Filter())

	systemPolicy := resources[3].(*AWSContextCurationPolicy)
	a.Equal("system-other-policy", *systemPolicy.ID)
	a.EqualError(systemPolicy.Filter(), "cannot delete AWS-created default curation policy")

	deleted := resources[4].(*AWSContextCurationPolicy)
	a.Equal("policy-3", *deleted.ID)
	a.EqualError(deleted.Filter(), "already deleted")

	noARN := resources[5].(*AWSContextCurationPolicy)
	a.Equal("policy-4", *noARN.ID)
	a.Nil(noARN.Tags)
	a.Equal("policy-4", noARN.String())
	a.NoError(noARN.Filter())
}

func Test_Mock_AWSContextCurationPolicy_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	lister := &AWSContextCurationPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AWSContextCurationPolicy_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		ListCurationPolicies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&awscontext.ListCurationPoliciesOutput{
			Items: []awscontexttypes.CurationPolicySummary{
				{
					Id:  ptr.String("policy-1"),
					Arn: ptr.String(testAWSContextCurationPolicyARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextThrottled("ListTagsForResource"))

	lister := &AWSContextCurationPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	policy := resources[0].(*AWSContextCurationPolicy)
	a.Equal("policy-1", *policy.ID)
	a.Nil(policy.Tags)
}

func Test_Mock_AWSContextCurationPolicy_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	listErr := testAWSContextThrottled("ListCurationPolicies")
	mockSvc.EXPECT().
		ListCurationPolicies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AWSContextCurationPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AWSContextCurationPolicy_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	policy := &AWSContextCurationPolicy{
		ID:                     ptr.String("policy-1"),
		ARN:                    ptr.String(testAWSContextCurationPolicyARN1),
		Name:                   ptr.String("policy-name"),
		Status:                 awscontexttypes.CurationPolicyStatusActive,
		CreatedAt:              &created,
		UpdatedAt:              &updated,
		LastPublishedVersion:   ptr.String("3"),
		AutoRejectAfterSeconds: ptr.Int64(604800),
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := policy.Properties()

	a.Equal("policy-1", props.Get("ID"))
	a.Equal(testAWSContextCurationPolicyARN1, props.Get("ARN"))
	a.Equal("policy-name", props.Get("Name"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("3", props.Get("LastPublishedVersion"))
	a.Equal("604800", props.Get("AutoRejectAfterSeconds"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("policy-name", policy.String())

	// A draft that was never published has no version, and one without auto-reject has no timeout.
	draftProps := (&AWSContextCurationPolicy{
		ID:     ptr.String("policy-2"),
		Status: awscontexttypes.CurationPolicyStatusDraft,
	}).Properties()
	a.Equal("DRAFT", draftProps.Get("Status"))
	a.Equal("", draftProps.Get("LastPublishedVersion"))
	a.Equal("", draftProps.Get("AutoRejectAfterSeconds"))
}

func Test_Mock_AWSContextCurationPolicy_String(t *testing.T) {
	a := assert.New(t)

	a.Equal("policy-1", (&AWSContextCurationPolicy{ID: ptr.String("policy-1")}).String())
	a.Equal("policy-1", (&AWSContextCurationPolicy{ID: ptr.String("policy-1"), Name: ptr.String("")}).String())
	a.Equal("", (&AWSContextCurationPolicy{}).String())
}

func Test_Mock_AWSContextCurationPolicy_Filter(t *testing.T) {
	cases := []struct {
		name   string
		id     *string
		status awscontexttypes.CurationPolicyStatus
		reason string
	}{
		{name: "active", id: ptr.String("policy-1"), status: awscontexttypes.CurationPolicyStatusActive},
		{name: "draft", id: ptr.String("policy-1"), status: awscontexttypes.CurationPolicyStatusDraft},
		{name: "no status", id: ptr.String("policy-1")},
		{name: "no id"},
		{
			// "system" is only a prefix when the hyphen follows it.
			name:   "system without hyphen",
			id:     ptr.String("systemic-policy"),
			status: awscontexttypes.CurationPolicyStatusActive,
		},
		{
			name:   "system inside id",
			id:     ptr.String("my-system-policy"),
			status: awscontexttypes.CurationPolicyStatusActive,
		},
		{
			name:   "default policy",
			id:     ptr.String("system-default-curation-policy"),
			status: awscontexttypes.CurationPolicyStatusActive,
			reason: "cannot delete AWS-created default curation policy",
		},
		{
			name:   "default policy draft",
			id:     ptr.String("system-default-curation-policy"),
			status: awscontexttypes.CurationPolicyStatusDraft,
			reason: "cannot delete AWS-created default curation policy",
		},
		{
			name:   "system prefix",
			id:     ptr.String("system-another-default"),
			status: awscontexttypes.CurationPolicyStatusActive,
			reason: "cannot delete AWS-created default curation policy",
		},
		{
			name:   "deleted",
			id:     ptr.String("policy-1"),
			status: awscontexttypes.CurationPolicyStatusDeleted,
			reason: "already deleted",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			policy := &AWSContextCurationPolicy{
				ID:     c.id,
				Status: c.status,
			}

			err := policy.Filter()
			if c.reason != "" {
				assert.EqualError(t, err, c.reason)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

// The delete is synchronous, so there is no HandleWait: libnuke lists the policies again to finish the item.
func Test_Mock_AWSContextCurationPolicy_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCurationPolicy(gomock.Any(), gomock.Eq(&awscontext.DeleteCurationPolicyInput{
			CurationPolicyId: ptr.String("policy-1"),
		})).
		Return(&awscontext.DeleteCurationPolicyOutput{}, nil)

	policy := &AWSContextCurationPolicy{
		svc: mockSvc,
		ID:  ptr.String("policy-1"),
	}

	a.Nil(policy.Remove(context.TODO()))

	var r resource.Resource = policy
	_, waits := r.(resource.HandleWaitHook)
	a.False(waits)
}

func Test_Mock_AWSContextCurationPolicy_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCurationPolicy(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("DeleteCurationPolicy"))

	policy := &AWSContextCurationPolicy{
		svc: mockSvc,
		ID:  ptr.String("policy-1"),
	}

	a.Nil(policy.Remove(context.TODO()))
}

// A policy that an agent context is still associated with can't be deleted until that agent context is
// deleted or the policy is disassociated. That is a plain error, retried on every pass, never a hold, which
// would never time out. The same goes for any other error.
func Test_Mock_AWSContextCurationPolicy_RemoveError(t *testing.T) {
	cases := map[string]error{
		"associated with agent context": testAWSContextConflict("DeleteCurationPolicy",
			awscontexttypes.ResourceTypeAgentContext),
		"conflict about the policy": testAWSContextConflict("DeleteCurationPolicy",
			awscontexttypes.ResourceTypeCurationPolicy),
		"conflict without type": testAWSContextConflict("DeleteCurationPolicy", ""),
		"throttled":             testAWSContextThrottled("DeleteCurationPolicy"),
		"access denied": testAWSContextError("DeleteCurationPolicy",
			&awscontexttypes.AccessDeniedException{Message: ptr.String("denied")}),
	}

	for name, deleteErr := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			mockSvc.EXPECT().
				DeleteCurationPolicy(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			policy := &AWSContextCurationPolicy{
				svc: mockSvc,
				ID:  ptr.String("policy-1"),
			}

			err := policy.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))

			var wait liberrors.ErrWaitResource
			a.False(errors.As(err, &wait))
		})
	}
}

// A policy can't be deleted while an agent context is associated with it, so agent contexts are removed first.
func Test_Mock_AWSContextCurationPolicy_DependsOn(t *testing.T) {
	a := assert.New(t)

	reg := registry.GetRegistration(AWSContextCurationPolicyResource)
	if !a.NotNil(reg) {
		return
	}

	a.Equal([]string{AWSContextAgentContextResource}, reg.DependsOn)
}
