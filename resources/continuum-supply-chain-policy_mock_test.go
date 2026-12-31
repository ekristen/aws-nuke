package resources

import (
	"context"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
)

const (
	testContinuumPolicyARN1      = "arn:aws:continuum:eu-central-1:012345678901:supply-chain-policy/policy1"
	testContinuumPolicyARN2      = "arn:aws:continuum:eu-central-1:012345678901:supply-chain-policy/policy2"
	testContinuumManagedARN      = "arn:aws:continuum:eu-central-1:012345678901:supply-chain-managed-policy/baseline"
	testContinuumManagedByEntity = "service.amazonaws.com"
)

func Test_Mock_ContinuumSupplyChainPolicy_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListSupplyChainPolicies(gomock.Any(), gomock.Eq(&continuum.ListSupplyChainPoliciesInput{
				PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&continuum.ListSupplyChainPoliciesOutput{
				Policies: []continuumtypes.PolicyListEntry{
					&continuumtypes.PolicyListEntryMemberPolicy{Value: continuumtypes.PolicySummary{
						Id:         ptr.String("policy1"),
						Arn:        ptr.String(testContinuumPolicyARN1),
						Name:       ptr.String("policy-1"),
						PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
						CreatedAt:  &created,
						UpdatedAt:  &updated,
					}},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumPolicyARN1),
			})).
			Return(&continuum.ListTagsForResourceOutput{Tags: map[string]string{"env": "test"}}, nil),
		mockSvc.EXPECT().
			ListSupplyChainPolicies(gomock.Any(), gomock.Eq(&continuum.ListSupplyChainPoliciesInput{
				PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&continuum.ListSupplyChainPoliciesOutput{
				Policies: []continuumtypes.PolicyListEntry{
					&continuumtypes.PolicyListEntryMemberPolicy{Value: continuumtypes.PolicySummary{
						Id:         ptr.String("policy2"),
						Arn:        ptr.String(testContinuumPolicyARN2),
						Name:       ptr.String("policy-2"),
						PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
					}},
					// Not expected with the type filter, but listed for Filter to skip if it is returned. Its
					// tags aren't looked up.
					&continuumtypes.PolicyListEntryMemberManagedPolicy{Value: continuumtypes.ManagedPolicySummary{
						Id:         ptr.String("baseline"),
						Arn:        ptr.String(testContinuumManagedARN),
						Name:       ptr.String("baseline-policy"),
						PolicyType: continuumtypes.SupplyChainPolicyTypeServiceManaged,
						ManagedBy:  ptr.String(testContinuumManagedByEntity),
					}},
					// An entry kind this SDK version doesn't know is skipped.
					&continuumtypes.UnknownUnionMember{Tag: "futurePolicy"},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: ptr.String(testContinuumPolicyARN2),
			})).
			Return(&continuum.ListTagsForResourceOutput{}, nil),
	)

	lister := &ContinuumSupplyChainPolicyLister{
		svc: mockSvc,
	}

	// Supply chain resources are also in a region the other Continuum resources aren't in.
	resources, err := lister.List(context.TODO(), continuumSupplyChainOnlyOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*ContinuumSupplyChainPolicy)
	a.Equal("policy1", *first.ID)
	a.Equal(testContinuumPolicyARN1, *first.ARN)
	a.Equal("policy-1", *first.Name)
	a.Equal(continuumtypes.SupplyChainPolicyTypeCustomerManaged, first.PolicyType)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)
	a.Nil(first.Filter())

	second := resources[1].(*ContinuumSupplyChainPolicy)
	a.Equal("policy2", *second.ID)
	a.Nil(second.Filter())

	managed := resources[2].(*ContinuumSupplyChainPolicy)
	a.Equal("baseline", *managed.ID)
	a.Equal(continuumtypes.SupplyChainPolicyTypeServiceManaged, managed.PolicyType)
	a.Equal(testContinuumManagedByEntity, *managed.ManagedBy)
	a.Nil(managed.Tags)
	a.Error(managed.Filter())
}

func Test_Mock_ContinuumSupplyChainPolicy_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumSupplyChainPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_ContinuumSupplyChainPolicy_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		ListSupplyChainPolicies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&continuum.ListSupplyChainPoliciesOutput{
			Policies: []continuumtypes.PolicyListEntry{
				&continuumtypes.PolicyListEntryMemberPolicy{Value: continuumtypes.PolicySummary{
					Id:  ptr.String("policy1"),
					Arn: ptr.String(testContinuumPolicyARN1),
				}},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumAccessDenied("ListTagsForResource"))

	lister := &ContinuumSupplyChainPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Nil(resources[0].(*ContinuumSupplyChainPolicy).Tags)
}

func Test_Mock_ContinuumSupplyChainPolicy_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListSupplyChainPolicies")
	mockSvc.EXPECT().
		ListSupplyChainPolicies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumSupplyChainPolicyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumSupplyChainPolicy_Filter(t *testing.T) {
	for _, policyType := range append(continuumtypes.SupplyChainPolicyType("").Values(), "") {
		t.Run(string(policyType), func(t *testing.T) {
			policy := &ContinuumSupplyChainPolicy{
				ID:         ptr.String("policy1"),
				PolicyType: policyType,
			}

			err := policy.Filter()
			if policyType == continuumtypes.SupplyChainPolicyTypeServiceManaged {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

func Test_Mock_ContinuumSupplyChainPolicy_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	policy := &ContinuumSupplyChainPolicy{
		ID:         ptr.String("policy1"),
		ARN:        ptr.String(testContinuumPolicyARN1),
		Name:       ptr.String("policy-1"),
		PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
		CreatedAt:  &created,
		UpdatedAt:  &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := policy.Properties()

	a.Equal("policy1", props.Get("ID"))
	a.Equal(testContinuumPolicyARN1, props.Get("ARN"))
	a.Equal("policy-1", props.Get("Name"))
	a.Equal("CUSTOMER_MANAGED", props.Get("PolicyType"))
	a.Equal("", props.Get("ManagedBy"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("policy-1", policy.String())

	a.Equal("policy1", (&ContinuumSupplyChainPolicy{ID: ptr.String("policy1")}).String())
	a.Equal("", (&ContinuumSupplyChainPolicy{}).String())
}

func Test_Mock_ContinuumSupplyChainPolicy_Remove(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSupplyChainPolicy(gomock.Any(), gomock.Eq(&continuum.DeleteSupplyChainPolicyInput{
			Id: ptr.String("policy1"),
		})).
		Return(&continuum.DeleteSupplyChainPolicyOutput{}, nil)

	policy := &ContinuumSupplyChainPolicy{
		svc: mockSvc,
		ID:  ptr.String("policy1"),
	}

	assert.Nil(t, policy.Remove(context.TODO()))
}

func Test_Mock_ContinuumSupplyChainPolicy_RemoveNotFound(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSupplyChainPolicy(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteSupplyChainPolicy"))

	policy := &ContinuumSupplyChainPolicy{
		svc: mockSvc,
		ID:  ptr.String("policy1"),
	}

	assert.Nil(t, policy.Remove(context.TODO()))
}

func Test_Mock_ContinuumSupplyChainPolicy_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testContinuumConflict("DeleteSupplyChainPolicy"),
		testContinuumAccessDenied("DeleteSupplyChainPolicy"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				DeleteSupplyChainPolicy(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			policy := &ContinuumSupplyChainPolicy{
				svc: mockSvc,
				ID:  ptr.String("policy1"),
			}

			err := policy.Remove(context.TODO())
			assert.ErrorIs(t, err, deleteErr)
			assertContinuumPlainError(t, err)
		})
	}
}
